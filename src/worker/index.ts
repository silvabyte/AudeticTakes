import { Layer } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { HttpApiBuilder } from 'effect/http-api'

import { catalogPath, feedPath, manifestPath } from '@audetic/open-doors'
import { D1Client } from '@effect/sql-d1'

import { AudeticApi, llmsTxtPath, mcpPath, songPagePrefix } from '../shared/api'
import { siteDomainHostname, wwwRedirectTarget } from '../shared/siteDomain'
import { AgentDocRoutes } from './agentDocs'
import { AudioRoutes } from './audio'
import { isBearerRequest } from './auth'
import { Env, type WorkerEnv } from './env'
import { FanExportRoutes } from './fanExport'
import { ApiHandlers } from './handlers'
import { McpRoutes } from './mcp'
import { handleLegacyMcp, isLegacyMcpRequest } from './mcpCompat'
import {
  OpenDoorsRoutes,
  isOpenDoorsPath,
  preflightResponse,
  withPublicCors,
} from './openDoors'
import { PhotoRoutes } from './photo'
import { HomePageRoutes, SongPageRoutes } from './songPage'
import { Store } from './store'

export const makeHandler = (env: WorkerEnv) => {
  const Services = Store.layer.pipe(
    Layer.provideMerge(Env.layer(env)),
    Layer.provideMerge(D1Client.layer({ db: env.DB })),
  )

  const ApiRoutes = HttpApiBuilder.layer(AudeticApi).pipe(
    Layer.provide(ApiHandlers),
  )

  const App = Layer.mergeAll(
    ApiRoutes,
    AudioRoutes,
    AgentDocRoutes,
    PhotoRoutes,
    FanExportRoutes,
    HomePageRoutes,
    SongPageRoutes,
    OpenDoorsRoutes,
    McpRoutes(Services),
  ).pipe(
    HttpRouter.provideRequest(Services),
    Layer.provide(HttpServer.layerServices),
  )

  // NOTE: The request logger writes one line per request and the full cause
  // of any failure to the console, which Workers Logs keeps (see
  // alchemy.run.ts `observability`). `bun run logs` reads it back.
  return HttpRouter.toWebHandler(App).handler
}

type Handler = ReturnType<typeof makeHandler>

let cachedHandler: Handler | undefined

// NOTE: `/` is the public page; the Worker adds the artist's link preview
// tags to it.
const isWorkerPath = (pathname: string): boolean =>
  pathname === '/' ||
  pathname.startsWith('/api/') ||
  pathname.startsWith(songPagePrefix) ||
  pathname === mcpPath ||
  pathname === llmsTxtPath ||
  pathname === manifestPath ||
  pathname === feedPath

// NOTE: Cookie-authenticated writes from another site are refused. Requests
// that carry an agent key in the Authorization header are exempt: auth.ts
// never reads cookies for them, and browsers cannot add that header to a
// cross-site request without a CORS preflight, which this Worker never grants.
const isCrossSiteWrite = (request: Request, url: URL): boolean => {
  if (request.method === 'GET' || request.method === 'HEAD') {
    return false
  }
  if (isBearerRequest(request.headers.get('authorization'))) {
    return false
  }
  const origin = request.headers.get('origin')
  return origin !== null && origin !== url.origin
}

// Everything the Worker does with a request, given the way to get the Effect
// handler (built once per isolate in production, once per test in tests).
export const route = (
  request: Request,
  env: WorkerEnv,
  getHandler: () => Handler,
): Promise<Response> => {
  const url = new URL(request.url)
  // NOTE: Before the www redirect: browsers refuse a redirected preflight.
  if (request.method === 'OPTIONS' && isOpenDoorsPath(url.pathname)) {
    return Promise.resolve(preflightResponse())
  }
  const redirectTarget = wwwRedirectTarget(
    url,
    siteDomainHostname(env.SITE_DOMAIN),
  )
  if (redirectTarget !== null) {
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    const redirect = Response.redirect(redirectTarget, isRead ? 301 : 308)
    // NOTE: A browser follows a redirect to another origin only when the
    // redirect itself allows it, so an app given the www address needs the
    // CORS headers here too. They say nothing about what the target allows.
    return Promise.resolve(
      isRead && isOpenDoorsPath(url.pathname)
        ? withPublicCors(redirect)
        : redirect,
    )
  }
  if (!isWorkerPath(url.pathname)) {
    return env.ASSETS.fetch(request)
  }
  if (isCrossSiteWrite(request, url)) {
    return Promise.resolve(
      new Response('Cross-site request refused', { status: 403 }),
    )
  }
  const handler = getHandler()
  if (url.pathname === mcpPath && isLegacyMcpRequest(request)) {
    return handleLegacyMcp(request, forwarded => handler(forwarded))
  }
  // NOTE: The public catalog reads the same for everyone, so any site may
  // read it (Open Doors).
  if (
    url.pathname === catalogPath &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    return handler(request).then(withPublicCors)
  }
  return handler(request)
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return route(request, env, () => (cachedHandler ??= makeHandler(env)))
  },
}
