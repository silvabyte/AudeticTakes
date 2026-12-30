// @vitest-environment node
// Open Doors end to end, through the real Worker handler on an in-memory D1
// and R2: what another origin (Audetic Tapes, a podcast app) may read, and
// what it must not.

import { Effect, Layer, Option, Schema } from 'effect'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_TAPES_URL,
  decodeCatalog,
  decodeManifest,
  photoUrlOf,
} from '@audetic/open-doors'
import { fixtures } from '@audetic/open-doors/fixtures'
import { D1Client } from '@effect/sql-d1'

import { Catalog, SongId, TakeId } from '../shared/domain'
import { signedAudioLink } from './audioLinks'
import { Env, type WorkerEnv } from './env'
import { makeHandler, route } from './index'
import { softwareVersion } from './openDoors'
import { Store } from './store'
import * as Studio from './studio'
import { fakeD1, fakeR2 } from './testWorker'

const origin = 'https://wrens.example'
const elsewhere = 'https://tapes.audetic.link'

const released = SongId.make('song-released')
const teaser = SongId.make('song-teaser')
const hidden = SongId.make('song-private')
const primaryTake = TakeId.make('take-primary')
const otherTake = TakeId.make('take-other')
const teaserTake = TakeId.make('take-teaser')
const hiddenTake = TakeId.make('take-private')

const RELEASED_AT = 1_766_500_000_000

let env: WorkerEnv
let sqlite: D1Database

const services = () =>
  Store.layer.pipe(
    Layer.provideMerge(Env.layer(env)),
    Layer.provideMerge(D1Client.layer({ db: env.DB })),
  )

const run = <A, E>(effect: Effect.Effect<A, E, Store | Env>) =>
  Effect.runPromise(effect.pipe(Effect.provide(services())))

const exec = (sql: string, ...params: ReadonlyArray<unknown>) =>
  sqlite
    .prepare(sql)
    .bind(...params)
    .run()

const addSong = (
  songId: SongId,
  title: string,
  status: string,
  takeId: TakeId,
  releasedAt: number | null,
  createdAt: number,
) =>
  exec(
    `INSERT INTO songs (id, title, status, primary_take_id, released_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
    songId,
    title,
    status,
    takeId,
    releasedAt,
    createdAt,
  )

const addTake = async (songId: SongId, takeId: TakeId, number: number) => {
  const key = `takes/${songId}/${takeId}`
  await exec(
    `INSERT INTO takes (id, song_id, number, source, mime_type, size_bytes, duration_ms, audio_key, created_at)
     VALUES (?, ?, ?, 'Upload', 'audio/wav', 64, 185400, ?, 0)`,
    takeId,
    songId,
    number,
    key,
  )
  await env.AUDIO.put(key, new Uint8Array(64), {
    httpMetadata: { contentType: 'audio/wav' },
  })
}

// NOTE: Workers always send Host, which the handler reads its origin from;
// Node's Request leaves it out.
const request = (url: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers)
  headers.set('host', new URL(url).host)
  return new Request(url, { ...init, headers })
}

const send = (url: string, init: RequestInit = {}) => {
  const handler = makeHandler(env)
  return route(request(url, init), env, () => handler)
}

const fetchPath = (path: string, init: RequestInit = {}) =>
  send(`${origin}${path}`, init)

const crossOrigin = { headers: { origin: elsewhere } }

// NOTE: The Workers runtime has crypto.subtle.timingSafeEqual; Node does not.
beforeAll(() => {
  if (!('timingSafeEqual' in crypto.subtle)) {
    Object.defineProperty(crypto.subtle, 'timingSafeEqual', {
      configurable: true,
      value: (left: Uint8Array, right: Uint8Array) =>
        left.byteLength === right.byteLength &&
        left.every((byte, index) => byte === right[index]),
    })
  }
})

const expectNoCors = (response: Response) => {
  expect(response.headers.get('access-control-allow-origin')).toBeNull()
  expect(response.headers.get('access-control-allow-credentials')).toBeNull()
}

const expectPublicCors = (response: Response) => {
  expect(response.headers.get('access-control-allow-origin')).toBe('*')
  expect(response.headers.get('access-control-allow-credentials')).toBeNull()
}

beforeEach(async () => {
  sqlite = fakeD1()
  env = {
    ASSETS: { fetch: async () => new Response('<html></html>') },
    DB: sqlite,
    AUDIO: fakeR2().bucket,
    ARTIST_USERNAME: 'artist',
    ARTIST_PASSWORD: 'secret',
    ARTIST_NAME: 'The Wrens',
  }
  await exec(
    `INSERT INTO profile (id, name, tagline, updated_at) VALUES (1, 'The Wrens', 'Songs & sea <shanties>', 0)`,
  )
  await addSong(
    released,
    'Harbor Lights',
    'Released',
    primaryTake,
    RELEASED_AT,
    3,
  )
  await addTake(released, otherTake, 1)
  await addTake(released, primaryTake, 2)
  await addSong(teaser, 'Undertow', 'Shadow', teaserTake, null, 2)
  await addTake(teaser, teaserTake, 1)
  await addSong(hidden, 'Kelp Forest', 'Private', hiddenTake, null, 1)
  await addTake(hidden, hiddenTake, 1)
})

describe('the manifest', () => {
  it('names the site and its doors, readable from any origin', async () => {
    const response = await fetchPath('/.well-known/audetic.json', crossOrigin)
    expect(response.status).toBe(200)
    expectPublicCors(response)
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    const manifest = decodeManifest(await response.json())
    expect(manifest).toEqual({
      v: 1,
      name: 'The Wrens',
      tagline: 'Songs & sea <shanties>',
      url: origin,
      catalog: `${origin}/api/catalog`,
      feed: `${origin}/feed.xml`,
      friends: [],
      evolution: false,
      software: { name: 'audetic-takes', version: softwareVersion },
    })
  })
})

describe('the catalog', () => {
  it('is readable from any origin and matches the contract', async () => {
    const response = await fetchPath('/api/catalog', crossOrigin)
    expect(response.status).toBe(200)
    expectPublicCors(response)
    const catalog = decodeCatalog(await response.json())
    expect(catalog.singles).toEqual([
      {
        _tag: 'Playable',
        songId: released,
        takeId: primaryTake,
        title: 'Harbor Lights',
        maybeDurationMs: 185400,
        maybeReleasedAt: RELEASED_AT,
        evolution: [],
      },
      { _tag: 'ComingSoon', songId: teaser, title: 'Undertow' },
    ])
  })

  it('answers HEAD the same way, for apps that check before reading', async () => {
    const response = await fetchPath('/api/catalog', {
      method: 'HEAD',
      ...crossOrigin,
    })
    expect(response.status).toBe(200)
    expectPublicCors(response)
  })

  it('links fans to Audetic Tapes by default', async () => {
    const catalog = await run(Studio.catalog(origin))
    expect(catalog.maybeCollectUrl).toEqual(
      Option.some(`${DEFAULT_TAPES_URL}/c?site=${encodeURIComponent(origin)}`),
    )
  })

  it('links to the Tapes the artist chose, or nowhere', async () => {
    env = { ...env, TAPES_URL: 'https://tapes.example/' }
    expect((await run(Studio.catalog(origin))).maybeCollectUrl).toEqual(
      Option.some(`https://tapes.example/c?site=${encodeURIComponent(origin)}`),
    )
    env = { ...env, TAPES_URL: 'off' }
    expect((await run(Studio.catalog(origin))).maybeCollectUrl).toEqual(
      Option.none(),
    )
  })

  it('publishes the band photo where readers resolve it, readable anywhere', async () => {
    await run(
      Studio.setPhoto(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])),
    )
    const catalog = decodeCatalog(
      await (await fetchPath('/api/catalog', crossOrigin)).json(),
    )
    const photoUrl = photoUrlOf(catalog.profile, origin)
    expect(photoUrl).toMatch(/^https:\/\/wrens\.example\/api\/photos\//)
    const photo = await fetchPath(new URL(photoUrl ?? '').pathname, crossOrigin)
    expect(photo.status).toBe(200)
    expect(photo.headers.get('content-type')).toBe('image/jpeg')
    expectPublicCors(photo)
  })

  it('decodes the contract fixtures', () => {
    const decode = Schema.decodeUnknownSync(Catalog)
    expect(decode(fixtures['catalog']).singles).toHaveLength(1)
    expect(decode(fixtures['catalog']).friends).toEqual([])
    expect(decode(fixtures['catalogV05']).friends).toHaveLength(2)
    expect(decode(fixtures['catalog']).profile.bio).toBe('')
    for (const name of [
      'catalog',
      'catalogV03',
      'catalogBandPage',
      'catalogV05',
    ]) {
      expect(() => decodeCatalog(fixtures[name])).not.toThrow()
    }
  })
})

describe('take audio', () => {
  it('of a released song’s primary take is public and readable anywhere', async () => {
    const response = await fetchPath(
      `/api/takes/${primaryTake}/audio`,
      crossOrigin,
    )
    expect(response.status).toBe(200)
    expectPublicCors(response)
    expect(response.headers.get('access-control-expose-headers')).toContain(
      'Content-Range',
    )
    expect(response.headers.get('cache-control')).toBe('public, max-age=86400')
  })

  it.each([
    ['another take of a released song', otherTake],
    ['a teaser’s take', teaserTake],
    ['a private song’s take', hiddenTake],
  ])('is not found for %s, with no CORS headers', async (_, takeId) => {
    const response = await fetchPath(`/api/takes/${takeId}/audio`, crossOrigin)
    expect(response.status).toBe(404)
    expectNoCors(response)
  })

  it('gets no CORS headers when a signed link authorized it', async () => {
    const link = await run(signedAudioLink(origin, hiddenTake))
    const response = await send(link.url, crossOrigin)
    expect(response.status).toBe(200)
    expectNoCors(response)
    expect(response.headers.get('cache-control')).toBe('private, max-age=0')
  })
})

describe('a song’s audio URL', () => {
  it('redirects to the primary take of a released song', async () => {
    const response = await fetchPath(`/listen/${released}/audio`, crossOrigin)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      `${origin}/api/takes/${primaryTake}/audio`,
    )
    expectPublicCors(response)
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
  })

  it.each([teaser, hidden, SongId.make('song-unknown')])(
    'is not found for %s',
    async songId => {
      const response = await fetchPath(`/listen/${songId}/audio`, crossOrigin)
      expect(response.status).toBe(404)
      expectNoCors(response)
    },
  )
})

describe('preflight', () => {
  it('is answered on Open Doors paths', async () => {
    const response = await fetchPath(`/api/takes/${primaryTake}/audio`, {
      method: 'OPTIONS',
      headers: {
        origin: elsewhere,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'range',
      },
    })
    expect(response.status).toBe(204)
    expectPublicCors(response)
    expect(response.headers.get('access-control-allow-headers')).toBe('Range')
  })

  it('is refused everywhere else', async () => {
    const response = await fetchPath('/api/songs', {
      method: 'OPTIONS',
      headers: { origin: elsewhere },
    })
    expect(response.status).toBe(403)
    expectNoCors(response)
  })
})

describe('the feed', () => {
  it('lists released songs for podcast apps', async () => {
    const response = await fetchPath('/feed.xml', crossOrigin)
    expect(response.status).toBe(200)
    expectPublicCors(response)
    expect(response.headers.get('content-type')).toContain(
      'application/rss+xml',
    )
    const xml = await response.text()
    expect(xml).toContain('<title>The Wrens</title>')
    expect(xml).toContain(
      '<description>Songs &amp; sea &lt;shanties&gt;</description>',
    )
    expect(xml).toContain('<podcast:medium>music</podcast:medium>')
    expect(xml).toContain(
      `<guid isPermaLink="false">audetic-takes:song:${released}</guid>`,
    )
    expect(xml).toContain(
      `<enclosure url="${origin}/api/takes/${primaryTake}/audio" length="64" type="audio/wav" />`,
    )
    expect(xml).toContain(
      `<pubDate>${new Date(RELEASED_AT).toUTCString()}</pubDate>`,
    )
    expect(xml).toContain('<itunes:duration>185</itunes:duration>')
    expect(xml).not.toContain('Undertow')
    expect(xml).not.toContain('Kelp Forest')
  })

  it('stays valid XML when a title holds characters XML forbids', async () => {
    await exec(
      `UPDATE songs SET title = ? WHERE id = ?`,
      'Harbor\u0000\u000b Lights\uffff 🌊',
      released,
    )
    const xml = await (await fetchPath('/feed.xml')).text()
    expect(xml).toContain('<title>Harbor Lights 🌊</title>')
  })
})

describe('release dates', () => {
  const song = () => run(Studio.songDetail(teaser)).then(detail => detail.song)

  it('are set when a song is released and kept while it stays released', async () => {
    const releasedSong = await run(
      Studio.updateSong(teaser, { status: 'Released' }),
    )
    expect(Option.isSome(releasedSong.maybeReleasedAt)).toBe(true)
    const renamed = await run(Studio.updateSong(teaser, { title: 'Undertow!' }))
    expect(renamed.maybeReleasedAt).toEqual(releasedSong.maybeReleasedAt)
    expect((await song()).maybeReleasedAt).toEqual(releasedSong.maybeReleasedAt)
  })

  it('stay unset for songs that were never released', async () => {
    const shadowed = await run(Studio.updateSong(hidden, { status: 'Shadow' }))
    expect(shadowed.maybeReleasedAt).toEqual(Option.none())
  })

  it('are filled in for songs released before the migration', async () => {
    const db = fakeD1({
      '0004_released_at.sql': before =>
        before.exec(
          `INSERT INTO songs (id, title, status, created_at, updated_at) VALUES
             ('a', 'Out', 'Released', 0, 42), ('b', 'Soon', 'Shadow', 0, 43)`,
        ),
    })
    const rows = await db
      .prepare('SELECT id, released_at FROM songs ORDER BY id')
      .all()
    expect(rows.results).toEqual([
      { id: 'a', released_at: 42 },
      { id: 'b', released_at: null },
    ])
  })
})

describe('resolveTapesUrl', () => {
  it('falls back to Audetic Tapes, and turns off on request', () => {
    expect(Studio.resolveTapesUrl(undefined)).toEqual(
      Option.some(DEFAULT_TAPES_URL),
    )
    expect(Studio.resolveTapesUrl('  ')).toEqual(Option.some(DEFAULT_TAPES_URL))
    expect(Studio.resolveTapesUrl('not a url')).toEqual(
      Option.some(DEFAULT_TAPES_URL),
    )
    expect(Studio.resolveTapesUrl('javascript:alert(1)')).toEqual(
      Option.some(DEFAULT_TAPES_URL),
    )
    expect(Studio.resolveTapesUrl('OFF')).toEqual(Option.none())
    expect(Studio.resolveTapesUrl('https://tapes.example//')).toEqual(
      Option.some('https://tapes.example'),
    )
  })
})
