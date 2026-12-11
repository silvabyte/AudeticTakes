import { Clock, Duration, Effect, Option, String } from 'effect'
import { HttpEffect, HttpServerRequest, HttpServerResponse } from 'effect/http'

import {
  Conflict,
  FanSignup,
  Invalid,
  NotAllowed,
  NotSignedIn,
} from '../shared/api'
import { type AgentKey, FanId, Viewer } from '../shared/domain'
import {
  AGENT_KEY_PREFIX,
  hashPassword,
  newSessionToken,
  sha256,
  timingSafeEqualText,
  verifyPassword,
} from './crypto'
import { Env } from './env'
import { Store } from './store'

export const SESSION_COOKIE = 'audetic_session'
const SESSION_TTL = Duration.days(30)

const cookieOptions = (request: HttpServerRequest.HttpServerRequest) => ({
  httpOnly: true,
  secure: !request.url.startsWith('http://localhost'),
  sameSite: 'lax' as const,
  path: '/',
})

// AGENT KEYS
// NOTE: A request with an Authorization header is authenticated by that header
// alone: its cookies are never read, so a bearer request cannot ride on a
// browser session and needs no CSRF check.

const LAST_USED_RESOLUTION = Duration.minutes(1)

const BEARER_PATTERN = /^Bearer\s+(\S+)\s*$/i

// The token of `Authorization: Bearer <token>`. A bare `Authorization: aud_...`
// is accepted too, because some agent platforms send the key without a scheme.
export const bearerToken = (
  authorization: string | null | undefined,
): Option.Option<string> =>
  Option.flatMap(Option.fromNullishOr(authorization), header => {
    const trimmed = String.trim(header)
    return trimmed.startsWith(AGENT_KEY_PREFIX) && !/\s/.test(trimmed)
      ? Option.some(trimmed)
      : Option.fromNullishOr(BEARER_PATTERN.exec(trimmed)?.[1])
  })

export const isBearerRequest = (authorization: string | null): boolean =>
  Option.isSome(bearerToken(authorization))

// Resolves an agent key secret to its key, recording when it was last used at
// most once per LAST_USED_RESOLUTION so ordinary calls stay read-only.
export const authenticateAgentKey = (secret: string) =>
  Effect.gen(function* () {
    if (!secret.startsWith(AGENT_KEY_PREFIX)) {
      return Option.none<AgentKey>()
    }
    const store = yield* Store
    const maybeKey = yield* store.findAgentKeyByHash(yield* sha256(secret))
    if (Option.isNone(maybeKey)) {
      return maybeKey
    }
    const key = maybeKey.value
    const now = yield* Clock.currentTimeMillis
    const isStale = Option.match(key.maybeLastUsedAt, {
      onNone: () => true,
      onSome: lastUsedAt =>
        now - lastUsedAt >= Duration.toMillis(LAST_USED_RESOLUTION),
    })
    if (isStale) {
      yield* store.touchAgentKey(key.id, now)
    }
    return maybeKey
  })

// VIEWER

type Credential = 'None' | 'Session' | 'AgentKey'

interface Authentication {
  readonly viewer: Viewer
  readonly credential: Credential
}

const visitor: Authentication = {
  viewer: Viewer.Visitor(),
  credential: 'None',
}

const authorizationHeader = HttpServerRequest.HttpServerRequest.pipe(
  Effect.map(request =>
    Option.fromUndefinedOr(request.headers['authorization']),
  ),
)

const sessionTokenHash = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  if (Option.isSome(yield* authorizationHeader)) {
    return Option.none<string>()
  }
  const maybeToken = Option.fromUndefinedOr(request.cookies[SESSION_COOKIE])
  if (Option.isNone(maybeToken)) {
    return Option.none<string>()
  }
  return Option.some(yield* sha256(maybeToken.value))
})

const authenticateHeader = (authorization: string) =>
  Effect.gen(function* () {
    const env = yield* Env
    const maybeToken = bearerToken(authorization)
    if (Option.isNone(maybeToken)) {
      return visitor
    }
    const maybeKey = yield* authenticateAgentKey(maybeToken.value)
    return Option.match(maybeKey, {
      onNone: () => visitor,
      onSome: (): Authentication => ({
        viewer: Viewer.Artist({ username: env.ARTIST_USERNAME }),
        credential: 'AgentKey',
      }),
    })
  })

const authenticateSession = Effect.gen(function* () {
  const store = yield* Store
  const maybeHash = yield* sessionTokenHash
  if (Option.isNone(maybeHash)) {
    return visitor
  }
  const maybeSession = yield* store.findSession(maybeHash.value)
  if (Option.isNone(maybeSession)) {
    return visitor
  }
  const session = maybeSession.value
  if (session.role === 'Artist') {
    return {
      viewer: Viewer.Artist({ username: session.subject }),
      credential: 'Session',
    } satisfies Authentication
  }
  const maybeFan = yield* store.findFanById(session.subject)
  return Option.match(maybeFan, {
    onNone: () => visitor,
    onSome: (fan): Authentication => ({
      viewer: Viewer.Fan({
        id: fan.id,
        username: fan.username,
        fullName: fan.fullName,
      }),
      credential: 'Session',
    }),
  })
})

const authenticate = Effect.gen(function* () {
  const maybeAuthorization = yield* authorizationHeader
  return Option.isSome(maybeAuthorization)
    ? yield* authenticateHeader(maybeAuthorization.value)
    : yield* authenticateSession
})

export const currentViewer = authenticate.pipe(
  Effect.map(({ viewer }) => viewer),
)

export const requireArtist = currentViewer.pipe(
  Effect.flatMap(viewer =>
    Viewer.match<Effect.Effect<string, NotSignedIn | NotAllowed>>(viewer, {
      Artist: ({ username }) => Effect.succeed(username),
      Fan: () => Effect.fail(new NotAllowed()),
      Visitor: () => Effect.fail(new NotSignedIn()),
    }),
  ),
)

// The artist signed in from a browser. Agent keys are refused, so an agent
// can never mint or revoke keys.
export const requireArtistSession = authenticate.pipe(
  Effect.flatMap(({ viewer, credential }) =>
    Viewer.match<Effect.Effect<string, NotSignedIn | NotAllowed>>(viewer, {
      Artist: ({ username }) =>
        credential === 'Session'
          ? Effect.succeed(username)
          : Effect.fail(new NotAllowed()),
      Fan: () => Effect.fail(new NotAllowed()),
      Visitor: () => Effect.fail(new NotSignedIn()),
    }),
  ),
)

export const isArtist = currentViewer.pipe(
  Effect.map(viewer => viewer._tag === 'Artist'),
)

const startSession = (role: 'Artist' | 'Fan', subject: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    const request = yield* HttpServerRequest.HttpServerRequest
    const token = newSessionToken()
    const tokenHash = yield* sha256(token)
    const now = yield* Clock.currentTimeMillis
    const expiresAt = now + Duration.toMillis(SESSION_TTL)
    yield* store.pruneSessions
    yield* store.createSession(tokenHash, role, subject, expiresAt)
    yield* HttpEffect.appendPreResponseHandler((_request, response) =>
      Effect.succeed(
        HttpServerResponse.setCookieUnsafe(response, SESSION_COOKIE, token, {
          ...cookieOptions(request),
          maxAge: SESSION_TTL,
        }),
      ),
    )
  })

export const signIn = (username: string, password: string) =>
  Effect.gen(function* () {
    const env = yield* Env
    const store = yield* Store
    const trimmedUsername = String.trim(username)

    const isArtistLogin =
      timingSafeEqualText(
        trimmedUsername.toLowerCase(),
        env.ARTIST_USERNAME.toLowerCase(),
      ) && timingSafeEqualText(password, env.ARTIST_PASSWORD)

    if (isArtistLogin) {
      yield* startSession('Artist', env.ARTIST_USERNAME)
      return Viewer.Artist({ username: env.ARTIST_USERNAME })
    }

    const maybeFan = yield* store.findFanByUsername(trimmedUsername)
    if (Option.isNone(maybeFan)) {
      yield* hashPassword(password)
      return yield* new NotSignedIn()
    }
    const fan = maybeFan.value
    const isValid = yield* verifyPassword(password, fan.password_hash)
    if (!isValid) {
      return yield* new NotSignedIn()
    }
    yield* startSession('Fan', fan.id)
    return Viewer.Fan({
      id: FanId.make(fan.id),
      username: fan.username,
      fullName: fan.full_name,
    })
  })

export const signOut = Effect.gen(function* () {
  const store = yield* Store
  const request = yield* HttpServerRequest.HttpServerRequest
  const maybeHash = yield* sessionTokenHash
  if (Option.isSome(maybeHash)) {
    yield* store.deleteSession(maybeHash.value)
  }
  yield* HttpEffect.appendPreResponseHandler((_request, response) =>
    Effect.succeed(
      HttpServerResponse.expireCookieUnsafe(
        response,
        SESSION_COOKIE,
        cookieOptions(request),
      ),
    ),
  )
})

const USERNAME_PATTERN = /^[a-z0-9_.-]{3,32}$/i
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const joinAsFan = (signup: FanSignup) =>
  Effect.gen(function* () {
    const env = yield* Env
    const store = yield* Store
    const username = String.trim(signup.username)
    const email = String.trim(signup.email).toLowerCase()
    const fullName = String.trim(signup.fullName)

    if (!USERNAME_PATTERN.test(username)) {
      return yield* new Invalid({
        message:
          'Usernames are 3-32 letters, numbers, dots, dashes or underscores.',
      })
    }
    if (username.toLowerCase() === env.ARTIST_USERNAME.toLowerCase()) {
      return yield* new Conflict({ message: 'That username is taken.' })
    }
    if (String.isEmpty(fullName)) {
      return yield* new Invalid({ message: 'Tell us your name.' })
    }
    if (!EMAIL_PATTERN.test(email)) {
      return yield* new Invalid({ message: 'That email does not look right.' })
    }
    if (signup.password.length < 8) {
      return yield* new Invalid({
        message: 'Passwords need at least 8 characters.',
      })
    }
    if (yield* store.fanIdentityTaken(username, email)) {
      return yield* new Conflict({
        message: 'That username or email already has an account.',
      })
    }

    const passwordHash = yield* hashPassword(signup.password)
    const fan = yield* store.createFan({
      username,
      fullName,
      email,
      maybePhone: Option.filter(
        Option.map(signup.maybePhone, String.trim),
        String.isNonEmpty,
      ),
      maybeMailingAddress: signup.maybeMailingAddress,
      passwordHash,
    })
    yield* startSession('Fan', fan.id)
    return Viewer.Fan({
      id: fan.id,
      username: fan.username,
      fullName: fan.fullName,
    })
  })
