// Expiring links to a take's audio that work without credentials, so an agent
// can hand a URL to a tool or person that cannot send an Authorization header.
// A link is `takeAudioPath(takeId)?expires=<unix seconds>&signature=<hmac>`,
// signed with a random per-deployment secret kept in the `settings` table.

import { Clock, Duration, Effect } from 'effect'

import { takeAudioPath } from '../shared/api'
import type { TakeId } from '../shared/domain'
import { hmacSha256, newSigningSecret, timingSafeEqualText } from './crypto'
import { Store } from './store'

export const AUDIO_LINK_TTL = Duration.hours(1)

const SIGNING_SECRET_SETTING = 'audio_link_signing_secret'

const signature = (takeId: TakeId, expiresAtSeconds: number) =>
  Store.use(store =>
    store.settingOrInit(SIGNING_SECRET_SETTING, newSigningSecret),
  ).pipe(
    Effect.flatMap(secret =>
      hmacSha256(secret, `take-audio:${takeId}:${expiresAtSeconds}`),
    ),
  )

export interface AudioLink {
  readonly url: string
  readonly expiresAt: number
}

export const signedAudioLink = (origin: string, takeId: TakeId) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const expiresAtSeconds = Math.floor(
      (now + Duration.toMillis(AUDIO_LINK_TTL)) / 1000,
    )
    const query = new URLSearchParams({
      expires: `${expiresAtSeconds}`,
      signature: yield* signature(takeId, expiresAtSeconds),
    })
    const link: AudioLink = {
      url: `${origin}${takeAudioPath(takeId)}?${query.toString()}`,
      expiresAt: expiresAtSeconds * 1000,
    }
    return link
  })

export const isValidAudioLink = (
  takeId: TakeId,
  expires: string,
  givenSignature: string,
) =>
  Effect.gen(function* () {
    if (!/^\d{1,12}$/.test(expires)) {
      return false
    }
    const expiresAtSeconds = Number(expires)
    const now = yield* Clock.currentTimeMillis
    if (expiresAtSeconds * 1000 <= now) {
      return false
    }
    const expected = yield* signature(takeId, expiresAtSeconds)
    return timingSafeEqualText(givenSignature, expected)
  })
