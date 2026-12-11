import { Effect } from 'effect'

// NOTE: Workers cap PBKDF2 at 100k iterations.
const PBKDF2_ITERATIONS = 100_000
const encoder = new TextEncoder()

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

export const fromBase64Url = (value: string): Uint8Array => {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

const randomBytes = (length: number): Uint8Array =>
  crypto.getRandomValues(new Uint8Array(length))

export const timingSafeEqual = (left: Uint8Array, right: Uint8Array): boolean =>
  left.byteLength === right.byteLength &&
  crypto.subtle.timingSafeEqual(left, right)

export const timingSafeEqualText = (left: string, right: string): boolean =>
  timingSafeEqual(encoder.encode(left), encoder.encode(right))

const deriveKey = (password: string, salt: Uint8Array, iterations: number) =>
  Effect.promise(async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    )
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      key,
      256,
    )
    return new Uint8Array(bits)
  })

export const hashPassword = (password: string) => {
  const salt = randomBytes(16)
  return deriveKey(password, salt, PBKDF2_ITERATIONS).pipe(
    Effect.map(
      hash =>
        `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(hash)}`,
    ),
  )
}

export const verifyPassword = (password: string, stored: string) => {
  const [scheme, iterations, salt, hash] = stored.split('$')
  if (
    scheme !== 'pbkdf2-sha256' ||
    iterations === undefined ||
    salt === undefined ||
    hash === undefined
  ) {
    return Effect.succeed(false)
  }
  return deriveKey(password, fromBase64Url(salt), Number(iterations)).pipe(
    Effect.map(derived => timingSafeEqual(derived, fromBase64Url(hash))),
  )
}

export const newSessionToken = (): string => toBase64Url(randomBytes(32))

export const sha256 = (value: string) =>
  Effect.promise(() =>
    crypto.subtle.digest('SHA-256', encoder.encode(value)),
  ).pipe(Effect.map(digest => toBase64Url(new Uint8Array(digest))))

// AGENT KEYS

export const AGENT_KEY_PREFIX = 'aud_'

export const newAgentKeySecret = (): string =>
  `${AGENT_KEY_PREFIX}${toBase64Url(randomBytes(32))}`

// The part of a secret shown in Setup so the artist can tell keys apart.
export const agentKeyDisplayPrefix = (secret: string): string =>
  secret.slice(0, AGENT_KEY_PREFIX.length + 8)

// SIGNED LINKS

export const newSigningSecret = (): string => toBase64Url(randomBytes(32))

export const hmacSha256 = (secret: string, message: string) =>
  Effect.promise(async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(message),
    )
    return toBase64Url(new Uint8Array(signature))
  })
