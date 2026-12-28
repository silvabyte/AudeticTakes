// @vitest-environment node
// The Evolution and Neighbors MCP tools end to end: an agent key, a JSON-RPC
// tools/call over HTTP to /mcp, and the real Worker on an in-memory D1 and R2.

import { Schema } from 'effect'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { createAgentKey } from './agentKeys'
import { polyfillTimingSafeEqual, testSite } from './testWorker'

type Site = ReturnType<typeof testSite>

let site: Site
let secret: string

beforeAll(polyfillTimingSafeEqual)

beforeEach(async () => {
  site = testSite()
  secret = (await site.run(createAgentKey('Claude'))).secret
  await site.exec(
    `INSERT INTO songs (id, title, status, primary_take_id, created_at, updated_at)
     VALUES ('song-1', 'Harbor Lights', 'Private', 'take-2', 0, 0)`,
  )
  for (const [id, number] of [
    ['take-1', 1],
    ['take-2', 2],
  ] as const) {
    await site.exec(
      `INSERT INTO takes (id, song_id, number, label, source, mime_type, size_bytes, audio_key, created_at)
       VALUES (?, 'song-1', ?, 'private label', 'Upload', 'audio/wav', 1, ?, ?)`,
      id,
      number,
      `k-${id}`,
      number,
    )
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const decodeToolResult = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.optionalKey(Schema.Boolean),
      structuredContent: Schema.optionalKey(Schema.Unknown),
      content: Schema.Array(Schema.Struct({ text: Schema.String })),
    }),
  }),
)

// NOTE: Most agents still speak a session-based MCP revision; mcpCompat.ts
// translates it, so this goes through the same path they do.
const callTool = async (name: string, args: Record<string, unknown>) => {
  const response = await site.fetchPath('/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${secret}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  })
  const body = await response.text()
  const json = body.startsWith('{')
    ? JSON.parse(body)
    : JSON.parse(
        body
          .split('\n')
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5))
          .join(''),
      )
  const result = decodeToolResult(json).result
  const isError = result.isError === true
  const text = result.content.map(part => part.text).join('')
  return {
    isError,
    value: isError ? undefined : (result.structuredContent ?? JSON.parse(text)),
    text,
  }
}

describe('Evolution tools', () => {
  it('share a take and preview what fans will hear once released', async () => {
    const shared = await callTool('share_take_in_evolution', {
      takeId: 'take-1',
      shared: true,
    })
    expect(shared.isError).toBe(false)
    expect(shared.value).toMatchObject({
      take: { id: 'take-1', maybeSharedAt: expect.any(Number) },
      evolution: {
        status: 'Private',
        isPublic: false,
        takes: [
          { takeId: 'take-1', number: 1, isPrimary: false },
          { takeId: 'take-2', number: 2, isPrimary: true },
        ],
      },
    })
    expect(JSON.stringify(shared.value.evolution)).not.toContain(
      'private label',
    )
  })

  it('set a liner note, and refuse one that is too long', async () => {
    const noted = await callTool('set_take_liner_note', {
      takeId: 'take-1',
      note: 'First night in the new room.',
    })
    expect(noted.value).toMatchObject({
      maybeLinerNote: 'First night in the new room.',
    })
    const tooLong = await callTool('set_take_liner_note', {
      takeId: 'take-1',
      note: 'x'.repeat(501),
    })
    expect(tooLong.isError).toBe(true)
    expect(tooLong.text).toContain('500')
  })

  it('preview a song with nothing shared as having no Evolution', async () => {
    const preview = await callTool('get_evolution', { songId: 'song-1' })
    expect(preview.value).toMatchObject({ songId: 'song-1', takes: [] })
  })
})

describe('Neighbor tools', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            v: 1,
            name: 'Mara',
            tagline: '',
            url: 'https://mara.band',
            catalog: 'https://mara.band/api/catalog',
            feed: 'https://mara.band/feed.xml',
            neighbors: [],
            evolution: false,
            software: { name: 'audetic-takes', version: '0.5.0' },
          }),
        ),
    )
  })

  it('add, list, reorder and remove neighbors', async () => {
    const added = await callTool('add_neighbor', { url: 'mara.band' })
    expect(added.value).toMatchObject({
      origin: 'https://mara.band',
      name: 'Mara',
    })
    const listed = await callTool('list_neighbors', {})
    expect(listed.value).toMatchObject({
      neighbors: [{ origin: 'https://mara.band' }],
    })
    const reordered = await callTool('reorder_neighbors', {
      origins: ['https://mara.band'],
    })
    expect(reordered.isError).toBe(false)
    const checked = await callTool('check_neighbors', {})
    expect(checked.value).toMatchObject({
      neighbors: [{ origin: 'https://mara.band', name: 'Mara' }],
    })
    const removed = await callTool('remove_neighbor', {
      origin: 'https://mara.band',
    })
    expect(removed.value).toEqual({ removedOrigin: 'https://mara.band' })
    const missing = await callTool('remove_neighbor', {
      origin: 'https://mara.band',
    })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('list_neighbors')
  })

  it('explain why a site cannot be added', async () => {
    const result = await callTool('add_neighbor', { url: 'not a url at all' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Audetic site')
  })
})
