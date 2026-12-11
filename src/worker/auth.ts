import { Clock, Duration, Effect, Option, String } from 'effect'
import { HttpEffect, HttpServerRequest, HttpServerResponse } from 'effect/http'

import {
  Conflict,
  FanSignup,
  Invalid,
  NotAllowed,
  NotSignedIn,
} from '../shared/api'
import { FanId, Viewer } from '../shared/domain'
import {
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

const sessionTokenHash = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const maybeToken = Option.fromUndefinedOr(request.cookies[SESSION_COOKIE])
  if (Option.isNone(maybeToken)) {
    return Option.none<string>()
  }
  return Option.some(yield* sha256(maybeToken.value))
})

export const currentViewer = Effect.gen(function* () {
  const store = yield* Store
  const maybeHash = yield* sessionTokenHash
  if (Option.isNone(maybeHash)) {
    return Viewer.Visitor()
  }
  const maybeSession = yield* store.findSession(maybeHash.value)
  if (Option.isNone(maybeSession)) {
    return Viewer.Visitor()
  }
  const session = maybeSession.value
  if (session.role === 'Artist') {
    return Viewer.Artist({ username: session.subject })
  }
  const maybeFan = yield* store.findFanById(session.subject)
  return Option.match(maybeFan, {
    onNone: () => Viewer.Visitor(),
    onSome: fan =>
      Viewer.Fan({
        id: fan.id,
        username: fan.username,
        fullName: fan.fullName,
      }),
  })
})

export const requireArtist = currentViewer.pipe(
  Effect.flatMap(viewer =>
    Viewer.match<Effect.Effect<string, NotSignedIn | NotAllowed>>(viewer, {
      Artist: ({ username }) => Effect.succeed(username),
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
