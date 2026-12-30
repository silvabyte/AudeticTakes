// Test doubles for running the real Worker handler in Node: an in-memory D1
// (node:sqlite, with every migration applied) and an in-memory R2 bucket.
// Only what the Worker calls is implemented. Worker code must not import this.
// testSite() puts them together into a whole site behind the real handler.

import { Effect, Layer } from 'effect'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { D1Client } from '@effect/sql-d1'

import { Env, type WorkerEnv } from './env'
import { makeHandler, route } from './index'
import { Store } from './store'

// FAKE D1

// `beforeMigration` runs just before the migration file it names, so a test
// can store rows the way an older release did. `onQuery` runs just before
// every query the Worker makes, with its SQL.
export const fakeD1 = (
  beforeMigration: Readonly<Record<string, (db: DatabaseSync) => void>> = {},
  onQuery: (sql: string) => void = () => {},
): D1Database => {
  const db = new DatabaseSync(':memory:')
  for (const file of [...readdirSync('migrations')].sort()) {
    beforeMigration[file]?.(db)
    db.exec(readFileSync(`migrations/${file}`, 'utf8'))
  }
  const statement = (sql: string, params: ReadonlyArray<unknown>) => {
    const run = (asArrays: boolean) => {
      onQuery(sql)
      const prepared = db.prepare(sql)
      prepared.setReturnArrays(asArrays)
      return prepared.all(...params)
    }
    return {
      bind: (...next: ReadonlyArray<unknown>) => statement(sql, next),
      all: async () => ({ results: run(false), success: true, meta: {} }),
      raw: async () => run(true),
      run: async () => ({ results: run(false), success: true, meta: {} }),
      first: async () => run(false)[0] ?? null,
    }
  }
  const fake = {
    prepare: (sql: string) => statement(sql, []),
    batch: async (statements: ReadonlyArray<{ all: () => unknown }>) =>
      Promise.all(statements.map(prepared => prepared.all())),
    exec: async (sql: string) => {
      db.exec(sql)
      return { count: 0, duration: 0 }
    },
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- a test double with only what the Worker calls
  return fake as unknown as D1Database
}

// FAKE R2

interface StoredObject {
  readonly bytes: Uint8Array
  readonly etag: string
  readonly httpMetadata: R2HTTPMetadata
  readonly customMetadata: Record<string, string>
}

export const fakeR2 = () => {
  const objects = new Map<string, StoredObject>()
  let writes = 0
  let version = 0

  const describe = (key: string, object: StoredObject) => ({
    key,
    size: object.bytes.byteLength,
    etag: object.etag,
    httpEtag: `"${object.etag}"`,
    httpMetadata: object.httpMetadata,
    customMetadata: object.customMetadata,
  })

  const bucket = {
    head: async (key: string) => {
      const object = objects.get(key)
      return object === undefined ? null : describe(key, object)
    },
    get: async (
      key: string,
      options?: { range?: { offset: number; length: number } },
    ) => {
      const object = objects.get(key)
      if (object === undefined) {
        return null
      }
      const range = options?.range
      const bytes =
        range === undefined
          ? object.bytes
          : object.bytes.slice(range.offset, range.offset + range.length)
      return {
        ...describe(key, object),
        body: new Response(bytes.slice()).body,
        arrayBuffer: async () => bytes.slice().buffer,
      }
    },
    put: async (
      key: string,
      value: Uint8Array | ArrayBuffer,
      options?: {
        httpMetadata?: R2HTTPMetadata
        customMetadata?: Record<string, string>
        onlyIf?: { etagMatches?: string }
      },
    ) => {
      const current = objects.get(key)
      const required = options?.onlyIf?.etagMatches
      if (required !== undefined && current?.etag !== required) {
        return null
      }
      writes++
      const object: StoredObject = {
        bytes: new Uint8Array(value).slice(),
        etag: `v${++version}`,
        httpMetadata: options?.httpMetadata ?? {},
        customMetadata: options?.customMetadata ?? {},
      }
      objects.set(key, object)
      return describe(key, object)
    },
    delete: async (keys: string | ReadonlyArray<string>) => {
      for (const key of typeof keys === 'string' ? [keys] : keys) {
        objects.delete(key)
      }
    },
  }
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- a test double with only what the Worker calls
    bucket: bucket as unknown as R2Bucket,
    objects,
    writes: () => writes,
  }
}

// A WHOLE SITE
// NOTE: The real Worker (route() and makeHandler()) on a fresh in-memory D1
// and R2, as one artist's site at `origin`. Each call is a new site.

export const SITE_ORIGIN = 'https://wrens.example'

// NOTE: The Workers runtime has crypto.subtle.timingSafeEqual; Node does not.
export const polyfillTimingSafeEqual = () => {
  if (!('timingSafeEqual' in crypto.subtle)) {
    Object.defineProperty(crypto.subtle, 'timingSafeEqual', {
      configurable: true,
      value: (left: Uint8Array, right: Uint8Array) =>
        left.byteLength === right.byteLength &&
        left.every((byte, index) => byte === right[index]),
    })
  }
}

export const testSite = (overrides: Partial<WorkerEnv> = {}) => {
  const sqlite = overrides.DB ?? fakeD1()
  const r2 = fakeR2()
  const env: WorkerEnv = {
    ASSETS: { fetch: async () => new Response('<html></html>') },
    DB: sqlite,
    AUDIO: r2.bucket,
    ARTIST_USERNAME: 'artist',
    ARTIST_PASSWORD: 'secret',
    ARTIST_NAME: 'The Wrens',
    ...overrides,
  }
  const services = Store.layer.pipe(
    Layer.provideMerge(Env.layer(env)),
    Layer.provideMerge(D1Client.layer({ db: sqlite })),
  )
  const run = <A, E>(effect: Effect.Effect<A, E, Store | Env>) =>
    Effect.runPromise(effect.pipe(Effect.provide(services)))
  const exec = (sql: string, ...params: ReadonlyArray<unknown>) =>
    sqlite
      .prepare(sql)
      .bind(...params)
      .run()
  // NOTE: Workers always send Host, which the handler reads its origin from;
  // Node's Request leaves it out.
  const send = (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('host', new URL(url).host)
    const handler = makeHandler(env)
    return route(new Request(url, { ...init, headers }), env, () => handler)
  }
  const fetchPath = (path: string, init: RequestInit = {}) =>
    send(`${SITE_ORIGIN}${path}`, init)

  // A session cookie for the artist, or for a new fan.
  const sessionCookie = async (response: Response) => {
    const cookie = response.headers.get('set-cookie') ?? ''
    const match = /audetic_session=([^;]+)/.exec(cookie)
    if (match === null) {
      throw new Error(`No session cookie (${response.status})`)
    }
    return `audetic_session=${match[1]}`
  }
  const json = (body: unknown) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const signInAsArtist = async () =>
    sessionCookie(
      await fetchPath(
        '/api/session',
        json({ username: 'artist', password: 'secret' }),
      ),
    )
  const joinAsFan = async (username = 'jojo') =>
    sessionCookie(
      await fetchPath(
        '/api/fans',
        json({
          username,
          fullName: 'Jo Fan',
          email: `${username}@example.com`,
          password: 'a long fan password',
          maybePhone: null,
          maybeMailingAddress: null,
        }),
      ),
    )

  return {
    env,
    sqlite,
    r2,
    run,
    exec,
    send,
    fetchPath,
    signInAsArtist,
    joinAsFan,
  }
}
