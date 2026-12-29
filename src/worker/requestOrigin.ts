import { Array, Effect, Option } from 'effect'
import { HttpServerRequest } from 'effect/http'

import { canonicalOrigin, siteDomainHostname } from '../shared/siteDomain'
import { Env } from './env'

// This site's origin as the request names it, such as https://wrens.example,
// or '' when the request has no usable URL.
export const requestOrigin = Effect.map(
  HttpServerRequest.HttpServerRequest,
  request =>
    Option.getOrElse(
      Option.map(HttpServerRequest.toURL(request), url => url.origin),
      () => '',
    ),
)

// The origin public links name: the artist's own domain when SITE_DOMAIN is
// set, else the address this request came in on. Shared links, the catalog,
// the manifest and the feed use it, so other sites and apps see one address.
export const linkOrigin = Effect.gen(function* () {
  const env = yield* Env
  return canonicalOrigin(
    yield* requestOrigin,
    siteDomainHostname(env.SITE_DOMAIN),
  )
})

// Every address this site answers on that a neighbor might know it by: its
// own domain, if any, and the address this request came in on. A site that
// lists either one lists this site.
export const ownOrigins = Effect.gen(function* () {
  const origins = [yield* linkOrigin, yield* requestOrigin]
  return Array.dedupe(Array.filter(origins, origin => origin !== ''))
})
