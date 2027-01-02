import { Clock, Duration, Effect, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { SESSION_TTL } from './shared/domain'

// What this browser remembers about the artist's sign-in, so the recorder can
// open when the server can't be reached.
//
// NOTE: This is a hint about which screen to show, never a credential. It holds
// no token, password or name, and nothing on the server trusts it: the session
// itself stays in an HttpOnly cookie that scripts can't read. Someone who
// forges it gets a recorder that can't load or save anything.

export const DeviceMemory = defineTaggedUnion({
  Nothing: {},
  // The server last confirmed the artist's session at `confirmedAt`.
  ArtistSignedIn: { confirmedAt: Schema.Number },
  // The artist signed out, but the server hasn't confirmed it. The cookie may
  // still work, so the sign-out has to be finished before trusting it.
  SignOutPending: {},
})
export type DeviceMemory = typeof DeviceMemory.Type

const STORAGE_KEY = 'audetic-takes:sign-in'

const StoredMemory = Schema.fromJsonString(DeviceMemory)

// NOTE: Browsers can refuse storage (private windows, blocked site data). The
// app then works as if it remembered nothing.
const write = (memory: DeviceMemory) =>
  Schema.encodeEffect(StoredMemory)(memory).pipe(
    Effect.flatMap(text =>
      Effect.try(() => window.localStorage.setItem(STORAGE_KEY, text)),
    ),
    Effect.ignore,
  )

const read = Effect.try(() => window.localStorage.getItem(STORAGE_KEY)).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(StoredMemory)),
  Effect.orElseSucceed(() => DeviceMemory.Nothing()),
)

// A session can't outlive SESSION_TTL, so neither does the memory of one.
const isExpired = (memory: DeviceMemory, now: number): boolean =>
  memory._tag === 'ArtistSignedIn' &&
  now - memory.confirmedAt >= Duration.toMillis(SESSION_TTL)

export const recall = Effect.all({
  memory: read,
  now: Clock.currentTimeMillis,
}).pipe(
  Effect.map(({ memory, now }) =>
    Option.getOrElse(
      Option.liftPredicate(memory, known => !isExpired(known, now)),
      () => DeviceMemory.Nothing(),
    ),
  ),
)

export const rememberArtist = Clock.currentTimeMillis.pipe(
  Effect.flatMap(confirmedAt =>
    write(DeviceMemory.ArtistSignedIn({ confirmedAt })),
  ),
)

export const rememberSignOutPending = write(DeviceMemory.SignOutPending())

export const forget = Effect.try(() =>
  window.localStorage.removeItem(STORAGE_KEY),
).pipe(Effect.ignore)

// NOTE: Leaves a newer sign-in alone if one happened while the sign-out was
// still on its way.
export const forgetSignOut = read.pipe(
  Effect.flatMap(memory =>
    memory._tag === 'SignOutPending' ? forget : Effect.void,
  ),
)
