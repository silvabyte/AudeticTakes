import { Layer } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { HttpApiBuilder } from 'effect/http-api'

import { D1Client } from '@effect/sql-d1'

import { AudeticApi } from '../shared/api'
import { AudioRoutes } from './audio'
import { Env, type WorkerEnv } from './env'
import { ApiHandlers } from './handlers'
import { Store } from './store'

interface AssetsBinding {
  readonly fetch: (request: Request) => Promise<Response>
}

type Bindings = WorkerEnv & { readonly ASSETS: AssetsBinding }

const makeHandler = (env: WorkerEnv) => {
  const Services = Store.layer.pipe(
    Layer.provideMerge(Env.layer(env)),
    Layer.provideMerge(D1Client.layer({ db: env.DB })),
  )

  const ApiRoutes = HttpApiBuilder.layer(AudeticApi).pipe(
    Layer.provide(ApiHandlers),
  )

  const App = Layer.mergeAll(ApiRoutes, AudioRoutes).pipe(
    HttpRouter.provideRequest(Services),
    Layer.provide(HttpServer.layerServices),
  )

  return HttpRouter.toWebHandler(App, { disableLogger: true }).handler
}

let cachedHandler: ReturnType<typeof makeHandler> | undefined

const isCrossSiteWrite = (request: Request, url: URL): boolean => {
  if (request.method === 'GET' || request.method === 'HEAD') {
    return false
  }
  const origin = request.headers.get('origin')
  return origin !== null && origin !== url.origin
}

export default {
  fetch(request: Request, env: Bindings): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }
    if (isCrossSiteWrite(request, url)) {
      return Promise.resolve(
        new Response('Cross-site request refused', { status: 403 }),
      )
    }
    cachedHandler ??= makeHandler(env)
    return cachedHandler(request)
  },
}
