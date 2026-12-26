import { Effect, Option } from 'effect'
import { HttpServerRequest } from 'effect/http'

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
