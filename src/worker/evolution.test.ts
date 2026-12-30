// @vitest-environment node
// Evolution end to end, through the real Worker handler on an in-memory D1
// and R2: which takes the public hears, and that nothing becomes public by
// surprise. The audio matrix covers every song status × take role × viewer.

import { Option, Schema } from 'effect'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { decodeCatalog, decodeManifest, evolutionOf } from '@audetic/open-doors'

import { MAX_LINER_NOTE_LENGTH, SongId, Take, TakeId } from '../shared/domain'
import { signedAudioLink } from './audioLinks'
import * as Studio from './studio'
import {
  SITE_ORIGIN,
  fakeD1,
  polyfillTimingSafeEqual,
  testSite,
} from './testWorker'

type Site = ReturnType<typeof testSite>
type Status = 'Private' | 'Shadow' | 'Released'
type Role = 'primary' | 'shared' | 'unshared'
type Viewer = 'visitor' | 'fan' | 'artist' | 'signed link'

const songIds: Record<Status, SongId> = {
  Private: SongId.make('song-private'),
  Shadow: SongId.make('song-shadow'),
  Released: SongId.make('song-released'),
}

const takeIdOf = (status: Status, role: Role): TakeId =>
  TakeId.make(`take-${status}-${role}`)

// TK 01 shared, TK 02 not shared, TK 03 primary.
const numberOf: Record<Role, number> = { shared: 1, unshared: 2, primary: 3 }

const PRIVATE_LABEL = 'vox are flat, redo'
const LINER_NOTE = 'Voice memo on the ferry, first verse only.'

let site: Site
let artistCookie: string
let fanCookie: string

// Runs once, just before the Worker's next query that matches: what another
// request does at the worst moment.
let interruption:
  | { readonly before: RegExp; readonly run: () => void }
  | undefined

const storeSong = async (status: Status) => {
  const songId = songIds[status]
  await site.exec(
    `INSERT INTO songs (id, title, status, primary_take_id, released_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 0)`,
    songId,
    `${status} song`,
    status,
    takeIdOf(status, 'primary'),
    status === 'Released' ? 1_766_500_000_000 : null,
  )
  for (const role of ['shared', 'unshared', 'primary'] as const) {
    const takeId = takeIdOf(status, role)
    const key = `takes/${songId}/${takeId}`
    await site.exec(
      `INSERT INTO takes (id, song_id, number, label, source, mime_type, size_bytes, duration_ms, audio_key, created_at, shared_at, liner_note)
       VALUES (?, ?, ?, ?, 'Upload', 'audio/wav', 64, 1000, ?, ?, ?, ?)`,
      takeId,
      songId,
      numberOf[role],
      PRIVATE_LABEL,
      key,
      numberOf[role] * 1000,
      role === 'shared' ? 5 : null,
      role === 'primary' ? null : LINER_NOTE,
    )
    await site.env.AUDIO.put(key, new Uint8Array(64), {
      httpMetadata: { contentType: 'audio/wav' },
    })
  }
}

beforeAll(polyfillTimingSafeEqual)

beforeEach(async () => {
  interruption = undefined
  site = testSite({
    DB: fakeD1({}, sql => {
      if (interruption?.before.test(sql)) {
        const { run } = interruption
        interruption = undefined
        run()
      }
    }),
  })
  for (const status of ['Private', 'Shadow', 'Released'] as const) {
    await storeSong(status)
  }
  artistCookie = await site.signInAsArtist()
  fanCookie = await site.joinAsFan()
})

const fetchAudio = async (
  takeId: TakeId,
  viewer: Viewer,
  query = '',
): Promise<Response> => {
  const crossOrigin = { origin: 'https://tapes.audetic.link' }
  if (viewer === 'signed link') {
    const link = await site.run(signedAudioLink(SITE_ORIGIN, takeId))
    return site.send(`${link.url}${query === '' ? '' : `&${query}`}`, {
      headers: crossOrigin,
    })
  }
  const cookie =
    viewer === 'artist' ? artistCookie : viewer === 'fan' ? fanCookie : ''
  return site.fetchPath(
    `/api/takes/${takeId}/audio${query === '' ? '' : `?${query}`}`,
    { headers: { ...crossOrigin, ...(cookie === '' ? {} : { cookie }) } },
  )
}

const corsOf = (response: Response) =>
  response.headers.get('access-control-allow-origin')

describe('who hears a take', () => {
  const statuses = ['Private', 'Shadow', 'Released'] as const
  const roles = ['primary', 'shared', 'unshared'] as const
  const viewers = ['visitor', 'fan', 'artist', 'signed link'] as const

  const expected = (status: Status, role: Role, viewer: Viewer) => {
    if (viewer === 'artist' || viewer === 'signed link') {
      return { status: 200, cors: null, cache: 'private, max-age=0' }
    }
    if (status === 'Released' && role === 'primary') {
      return { status: 200, cors: '*', cache: 'public, max-age=86400' }
    }
    if (status === 'Released' && role === 'shared') {
      return { status: 200, cors: '*', cache: 'public, max-age=3600' }
    }
    return { status: 404, cors: null, cache: null }
  }

  const cases = statuses.flatMap(status =>
    roles.flatMap(role =>
      viewers.map(viewer => [status, role, viewer] as const),
    ),
  )

  it.each(cases)('%s song, %s take, %s', async (status, role, viewer) => {
    const response = await fetchAudio(takeIdOf(status, role), viewer)
    const want = expected(status, role, viewer)
    expect(response.status).toBe(want.status)
    expect(corsOf(response)).toBe(want.cors)
    expect(response.headers.get('access-control-allow-credentials')).toBeNull()
    if (want.cache !== null) {
      expect(response.headers.get('cache-control')).toBe(want.cache)
    }
  })

  it('is decided by the one rule for every take in the matrix', async () => {
    const detail = await site.run(Studio.songDetail(songIds.Released))
    expect(
      detail.takes.map(take => Studio.takeVisibility(detail.song, take)),
    ).toEqual(['Evolution', 'Private', 'Primary'])
  })
})

describe('Evolution takes are stream-only', () => {
  it('refuses the public a download of a shared take', async () => {
    for (const viewer of ['visitor', 'fan'] as const) {
      const response = await fetchAudio(
        takeIdOf('Released', 'shared'),
        viewer,
        'download',
      )
      expect(response.status).toBe(403)
      expect(response.headers.get('content-disposition')).toBeNull()
    }
  })

  it('still lets the public download the primary take, named without its label', async () => {
    const response = await fetchAudio(
      takeIdOf('Released', 'primary'),
      'visitor',
      'download',
    )
    expect(response.status).toBe(200)
    const disposition = response.headers.get('content-disposition') ?? ''
    expect(disposition).toContain('attachment')
    expect(disposition).toContain('Released song - TK 03')
    expect(disposition).not.toContain('vox')
  })

  it('lets the artist download any take, label and all', async () => {
    for (const viewer of ['artist', 'signed link'] as const) {
      const response = await fetchAudio(
        takeIdOf('Released', 'shared'),
        viewer,
        'download',
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('content-disposition')).toContain('vox')
    }
  })
})

describe('the catalog', () => {
  const readCatalog = async () => {
    const response = await site.fetchPath('/api/catalog')
    const text = await response.text()
    return { text, catalog: decodeCatalog(JSON.parse(text)) }
  }

  it('lists a released song’s Evolution, oldest first, with liner notes', async () => {
    const { catalog } = await readCatalog()
    const released = catalog.singles.find(
      track => track.songId === songIds.Released,
    )
    expect(released?._tag).toBe('Playable')
    expect(evolutionOf(released!)).toEqual([
      {
        takeId: takeIdOf('Released', 'shared'),
        number: 1,
        recordedAt: 1000,
        maybeDurationMs: 1000,
        maybeLinerNote: LINER_NOTE,
        isPrimary: false,
      },
      {
        takeId: takeIdOf('Released', 'primary'),
        number: 3,
        recordedAt: 3000,
        maybeDurationMs: 1000,
        maybeLinerNote: null,
        isPrimary: true,
      },
    ])
  })

  it('never shows a take’s label, or a take nobody shared', async () => {
    const { text } = await readCatalog()
    expect(text).not.toContain(PRIVATE_LABEL)
    for (const status of ['Private', 'Shadow', 'Released'] as const) {
      expect(text).not.toContain(takeIdOf(status, 'unshared'))
    }
    expect(text).not.toContain(takeIdOf('Shadow', 'shared'))
    expect(text).not.toContain(takeIdOf('Private', 'shared'))
  })

  it('shows a teaser’s Evolution only once it is released', async () => {
    const before = await readCatalog()
    expect(
      before.catalog.singles.find(track => track.songId === songIds.Shadow),
    ).toEqual({
      _tag: 'ComingSoon',
      songId: songIds.Shadow,
      title: 'Shadow song',
    })
    await site.run(Studio.updateSong(songIds.Shadow, { status: 'Released' }))
    const after = await readCatalog()
    const track = after.catalog.singles.find(
      found => found.songId === songIds.Shadow,
    )
    expect(evolutionOf(track!).map(take => take.number)).toEqual([1, 3])
  })

  it('hides a song’s Evolution the moment it is made private again', async () => {
    await site.run(Studio.updateSong(songIds.Released, { status: 'Private' }))
    const { text } = await readCatalog()
    expect(text).not.toContain(songIds.Released)
    const response = await fetchAudio(takeIdOf('Released', 'shared'), 'visitor')
    expect(response.status).toBe(404)
  })

  it('has no Evolution once the last shared take is unshared', async () => {
    await site.run(Studio.shareTake(takeIdOf('Released', 'shared'), false))
    const { catalog } = await readCatalog()
    const released = catalog.singles.find(
      track => track.songId === songIds.Released,
    )
    expect(evolutionOf(released!)).toEqual([])
    const response = await fetchAudio(takeIdOf('Released', 'shared'), 'visitor')
    expect(response.status).toBe(404)
  })

  it('drops a deleted take from the Evolution', async () => {
    await site.run(Studio.deleteTake(takeIdOf('Released', 'shared')))
    const { catalog } = await readCatalog()
    expect(catalog.singles.flatMap(evolutionOf)).toEqual([])
  })
})

describe('the manifest', () => {
  const readManifest = async () =>
    decodeManifest(
      await (await site.fetchPath('/.well-known/audetic.json')).json(),
    )

  it('says whether any released song has an Evolution', async () => {
    expect((await readManifest()).evolution).toBe(true)
    await site.run(Studio.shareTake(takeIdOf('Released', 'shared'), false))
    expect((await readManifest()).evolution).toBe(false)
  })
})

describe('the feed', () => {
  it('carries only the primary take', async () => {
    const xml = await (await site.fetchPath('/feed.xml')).text()
    expect(xml).toContain(takeIdOf('Released', 'primary'))
    expect(xml).not.toContain(takeIdOf('Released', 'shared'))
    expect(xml).not.toContain(LINER_NOTE)
    expect(xml).not.toContain(PRIVATE_LABEL)
  })
})

const decodeTake = Schema.decodeUnknownSync(Take)

describe('sharing a take', () => {
  const patchTake = (takeId: TakeId, body: unknown, cookie = artistCookie) =>
    site.fetchPath(`/api/takes/${takeId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    })

  it('is something only the artist can do', async () => {
    const takeId = takeIdOf('Released', 'unshared')
    expect((await patchTake(takeId, { isShared: true }, '')).status).toBe(401)
    expect(
      (await patchTake(takeId, { isShared: true }, fanCookie)).status,
    ).toBe(403)
    expect((await fetchAudio(takeId, 'visitor')).status).toBe(404)
  })

  it('makes the take public at once, and keeps its first share time', async () => {
    const takeId = takeIdOf('Released', 'unshared')
    const shared = await patchTake(takeId, { isShared: true })
    expect(shared.status).toBe(200)
    const first = decodeTake(await shared.json())
    expect(Option.isSome(first.maybeSharedAt)).toBe(true)
    expect((await fetchAudio(takeId, 'visitor')).status).toBe(200)

    const again = await patchTake(takeId, { isShared: true })
    expect(decodeTake(await again.json()).maybeSharedAt).toEqual(
      first.maybeSharedAt,
    )
  })

  it('changes only what is sent', async () => {
    const takeId = takeIdOf('Released', 'shared')
    const response = await patchTake(takeId, {
      maybeLinerNote: '  Night two  ',
    })
    expect(await response.json()).toMatchObject({
      maybeLabel: PRIVATE_LABEL,
      maybeLinerNote: 'Night two',
      maybeSharedAt: 5,
    })
    const cleared = await patchTake(takeId, { maybeLinerNote: '   ' })
    expect(await cleared.json()).toMatchObject({ maybeLinerNote: null })
  })

  it('refuses a liner note that is too long, changing nothing', async () => {
    const takeId = takeIdOf('Released', 'unshared')
    const response = await patchTake(takeId, {
      isShared: true,
      maybeLinerNote: 'x'.repeat(MAX_LINER_NOTE_LENGTH + 1),
    })
    expect(response.status).toBe(422)
    const { take } = await site.run(Studio.findTake(takeId))
    expect(take.maybeSharedAt).toEqual(Option.none())
  })

  it('still labels a take with the payload older apps send', async () => {
    const response = await patchTake(takeIdOf('Released', 'shared'), {
      maybeLabel: 'keeper',
    })
    expect(await response.json()).toMatchObject({ maybeLabel: 'keeper' })
  })
})

describe('the migration', () => {
  it('shares none of the takes that already exist', async () => {
    const db = fakeD1({
      '0005_evolution.sql': before => {
        before.exec(
          `INSERT INTO songs (id, title, status, primary_take_id, created_at, updated_at)
             VALUES ('s', 'Out', 'Released', 't2', 0, 0)`,
        )
        before.exec(
          `INSERT INTO takes (id, song_id, number, source, mime_type, size_bytes, audio_key, created_at)
             VALUES ('t1', 's', 1, 'Upload', 'audio/wav', 1, 'k1', 0),
                    ('t2', 's', 2, 'Upload', 'audio/wav', 1, 'k2', 0)`,
        )
      },
    })
    const rows = await db
      .prepare('SELECT id, shared_at, liner_note FROM takes ORDER BY id')
      .all()
    expect(rows.results).toEqual([
      { id: 't1', shared_at: null, liner_note: null },
      { id: 't2', shared_at: null, liner_note: null },
    ])
  })
})

describe('deleting a released song’s primary take', () => {
  const songAfter = async (status: Status) => {
    const { song } = await site.run(Studio.songDetail(songIds[status]))
    return {
      status: song.status,
      primary: Option.getOrNull(song.maybePrimaryTakeId),
    }
  }

  const deletePrimary = (status: Status) =>
    site.run(Studio.deleteTake(takeIdOf(status, 'primary')))

  it('promotes the newest shared take', async () => {
    await deletePrimary('Released')
    expect(await songAfter('Released')).toEqual({
      status: 'Released',
      primary: takeIdOf('Released', 'shared'),
    })
    const response = await fetchAudio(takeIdOf('Released', 'shared'), 'visitor')
    expect(response.status).toBe(200)
    const unshared = await fetchAudio(
      takeIdOf('Released', 'unshared'),
      'visitor',
    )
    expect(unshared.status).toBe(404)
  })

  it('picks the newest of several shared takes', async () => {
    await site.run(Studio.shareTake(takeIdOf('Released', 'unshared'), true))
    await deletePrimary('Released')
    expect((await songAfter('Released')).primary).toBe(
      takeIdOf('Released', 'unshared'),
    )
  })

  it('drops the song to a Teaser when no take is shared', async () => {
    await site.run(Studio.shareTake(takeIdOf('Released', 'shared'), false))
    await deletePrimary('Released')
    expect(await songAfter('Released')).toEqual({
      status: 'Shadow',
      primary: takeIdOf('Released', 'unshared'),
    })
    for (const role of ['shared', 'unshared'] as const) {
      const response = await fetchAudio(takeIdOf('Released', role), 'visitor')
      expect(response.status).toBe(404)
    }
    const listen = await site.fetchPath(`/listen/${songIds.Released}/audio`)
    expect(listen.status).toBe(404)
    const catalog = decodeCatalog(
      await (await site.fetchPath('/api/catalog')).json(),
    )
    expect(
      catalog.singles.find(track => track.songId === songIds.Released)?._tag,
    ).toBe('ComingSoon')
  })

  it('drops the song to a Teaser when it was the last take', async () => {
    await site.run(Studio.deleteTake(takeIdOf('Released', 'shared')))
    await site.run(Studio.deleteTake(takeIdOf('Released', 'unshared')))
    await deletePrimary('Released')
    expect(await songAfter('Released')).toEqual({
      status: 'Shadow',
      primary: null,
    })
  })

  it('leaves the song alone when the take was not primary', async () => {
    await site.run(Studio.deleteTake(takeIdOf('Released', 'unshared')))
    expect(await songAfter('Released')).toEqual({
      status: 'Released',
      primary: takeIdOf('Released', 'primary'),
    })
  })

  it('still promotes the newest take of a song that is not Released', async () => {
    for (const status of ['Private', 'Shadow'] as const) {
      await deletePrimary(status)
      expect(await songAfter(status)).toEqual({
        status,
        primary: takeIdOf(status, 'unshared'),
      })
    }
  })
})

describe('two changes to a song at once', () => {
  const songNow = async () =>
    (await site.run(Studio.songDetail(songIds.Released))).song

  const meanwhile = (sql: string, ...params: ReadonlyArray<string>) => {
    interruption = {
      before: /UPDATE songs/,
      run: () => void site.exec(sql, ...params),
    }
  }

  const takeSongPrivate = () =>
    meanwhile(
      `UPDATE songs SET status = 'Private' WHERE id = ?`,
      songIds.Released,
    )

  it('keeps a song private when its primary take is deleted meanwhile', async () => {
    takeSongPrivate()
    await site.run(Studio.deleteTake(takeIdOf('Released', 'primary')))
    const song = await songNow()
    expect(song.status).toBe('Private')
    // The rule for a Private song, not the one for the Released song it was.
    expect(song.maybePrimaryTakeId).toEqual(
      Option.some(takeIdOf('Released', 'unshared')),
    )
  })

  it('keeps a song private when it is renamed meanwhile', async () => {
    takeSongPrivate()
    await site.run(Studio.updateSong(songIds.Released, { title: 'New name' }))
    expect(await songNow()).toMatchObject({
      title: 'New name',
      status: 'Private',
    })
  })

  it('never promotes a take that is unshared meanwhile', async () => {
    meanwhile(
      'UPDATE takes SET shared_at = NULL WHERE id = ?',
      takeIdOf('Released', 'shared'),
    )
    await site.run(Studio.deleteTake(takeIdOf('Released', 'primary')))
    expect((await songNow()).status).toBe('Shadow')
    for (const role of ['shared', 'unshared'] as const) {
      const response = await fetchAudio(takeIdOf('Released', role), 'visitor')
      expect(response.status).toBe(404)
    }
  })

  it('moves the song off a take that becomes primary as it is deleted', async () => {
    interruption = {
      before: /DELETE FROM takes/,
      run: () =>
        void site.exec(
          'UPDATE songs SET primary_take_id = ? WHERE id = ?',
          takeIdOf('Released', 'unshared'),
          songIds.Released,
        ),
    }
    await site.run(Studio.deleteTake(takeIdOf('Released', 'unshared')))
    expect(await songNow()).toMatchObject({
      status: 'Released',
      maybePrimaryTakeId: Option.some(takeIdOf('Released', 'shared')),
    })
  })

  it('keeps the primary take when the one chosen instead is deleted meanwhile', async () => {
    meanwhile(
      'DELETE FROM takes WHERE id = ?',
      takeIdOf('Released', 'unshared'),
    )
    await site.run(
      Studio.updateSong(songIds.Released, {
        primaryTakeId: takeIdOf('Released', 'unshared'),
      }),
    )
    expect((await songNow()).maybePrimaryTakeId).toEqual(
      Option.some(takeIdOf('Released', 'primary')),
    )
  })
})
