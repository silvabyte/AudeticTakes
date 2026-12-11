// Lets MCP clients that speak the older, session-based revisions (2025-03-26
// to 2025-11-25) use the stateless 2026-07-28 server in ./mcp.ts.
//
// NOTE: On Workers the MCP server must be request-scoped, and Effect's
// request-scoped transport accepts only the stateless 2026-07-28 revision.
// Older clients start with `initialize` and send no per-request metadata, so
// this translates at the HTTP boundary: `initialize` is answered from
// `server/discover`, notifications are acknowledged, and every other request
// gets the 2026-07-28 headers and `_meta` before it reaches the server. No
// session id is issued, which those revisions allow. Every translated request
// still passes the agent key check.

const STATELESS_VERSION = '2026-07-28'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const FALLBACK_LEGACY_VERSION = '2025-06-18'

const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_CAPABILITIES_META = 'io.modelcontextprotocol/clientCapabilities'
const SERVER_INFO_META = 'io.modelcontextprotocol/serverInfo'

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const ROUTING_KEY: Record<string, string> = {
  'tools/call': 'name',
  'prompts/get': 'name',
  'resources/read': 'uri',
}

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/

export const isLegacyMcpRequest = (request: Request): boolean =>
  request.method === 'POST' &&
  request.headers.get('mcp-protocol-version') !== STATELESS_VERSION

const statelessRequest = (
  original: Request,
  method: string,
  params: Json,
  id: unknown,
): Request => {
  const headers = new Headers(original.headers)
  headers.delete('mcp-session-id')
  headers.delete('content-length')
  headers.set('content-type', 'application/json')
  headers.set('accept', 'application/json, text/event-stream')
  headers.set('mcp-protocol-version', STATELESS_VERSION)
  headers.set('mcp-method', method)
  const routingKey = ROUTING_KEY[method]
  const routingValue = routingKey === undefined ? undefined : params[routingKey]
  if (typeof routingValue === 'string' && PRINTABLE_ASCII.test(routingValue)) {
    headers.set('mcp-name', routingValue)
  }
  const meta = isRecord(params['_meta']) ? params['_meta'] : {}
  const body = {
    jsonrpc: '2.0',
    id,
    method,
    params: {
      ...params,
      _meta: {
        ...meta,
        [PROTOCOL_VERSION_META]: STATELESS_VERSION,
        [CLIENT_CAPABILITIES_META]: {},
      },
    },
  }
  return new Request(original.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const answerInitialize = async (
  request: Request,
  message: Json,
  forward: (request: Request) => Promise<Response>,
): Promise<Response> => {
  const discovered = await forward(
    statelessRequest(request, 'server/discover', {}, message['id']),
  )
  if (!discovered.ok) {
    return discovered
  }
  const reply: unknown = await discovered.json()
  if (!isRecord(reply) || !isRecord(reply['result'])) {
    return jsonResponse(reply)
  }
  const result = reply['result']
  const meta = isRecord(result['_meta']) ? result['_meta'] : {}
  const params = isRecord(message['params']) ? message['params'] : {}
  const requested = params['protocolVersion']
  const protocolVersion =
    typeof requested === 'string' && LEGACY_VERSIONS.includes(requested)
      ? requested
      : FALLBACK_LEGACY_VERSION
  return jsonResponse({
    jsonrpc: '2.0',
    id: message['id'],
    result: {
      protocolVersion,
      capabilities: result['capabilities'] ?? { tools: {} },
      serverInfo: meta[SERVER_INFO_META] ?? {
        name: 'Audetic Takes',
        version: '1.0.0',
      },
      instructions: result['instructions'],
    },
  })
}

export const handleLegacyMcp = async (
  request: Request,
  forward: (request: Request) => Promise<Response>,
): Promise<Response> => {
  const message: unknown = await request
    .clone()
    .json()
    .catch(() => undefined)
  if (!isRecord(message) || typeof message['method'] !== 'string') {
    return forward(request)
  }
  const method = message['method']
  const params = isRecord(message['params']) ? message['params'] : {}

  if (!('id' in message)) {
    // A notification such as notifications/initialized. Check the key, then
    // acknowledge: there is no session for it to change.
    const probe = await forward(
      statelessRequest(request, 'server/discover', {}, 0),
    )
    return probe.status === 401 ? probe : new Response(null, { status: 202 })
  }
  if (method === 'initialize') {
    return answerInitialize(request, message, forward)
  }
  return forward(statelessRequest(request, method, params, message['id']))
}
