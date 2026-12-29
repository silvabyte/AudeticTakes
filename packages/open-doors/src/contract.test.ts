import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { fixtures } from './fixtures'
import {
  DEFAULT_TAPES_URL,
  type Manifest,
  catalogTracks,
  collectEvolutionUrl,
  collectEvolutionUrlFrom,
  collectSiteUrl,
  collectSongUrl,
  collectSongUrlFrom,
  decodeCatalog,
  decodeManifest,
  evolutionOf,
  isAudeticTakes,
  listsNeighbor,
  manifestUrl,
  normalizeOrigin,
  photoUrlOf,
  siteName,
  songAudioPath,
  songPagePath,
  takeAudioPath,
  walkNeighbors,
} from './index'

describe('the manifest', () => {
  it('decodes the fixture', () => {
    const manifest = decodeManifest(fixtures['manifest'])
    expect(manifest.v).toBe(1)
    expect(isAudeticTakes(manifest)).toBe(true)
  })

  it('ignores fields a newer site adds', () => {
    const manifest = decodeManifest(
      Object.assign({}, fixtures['manifest'], { v: 2, rings: [] }),
    )
    expect(manifest.v).toBe(2)
  })

  it('decodes a v0.5 manifest with neighbors and evolution', () => {
    const manifest = decodeManifest(fixtures['manifestV05'])
    expect(manifest.evolution).toBe(true)
    expect(manifest.neighbors.map(neighbor => neighbor.name)).toEqual([
      'Mara',
      'Low Tide',
    ])
    expect(listsNeighbor(manifest, 'mara.band')).toBe(true)
    expect(listsNeighbor(manifest, 'https://mara.band/listen/x')).toBe(true)
    expect(listsNeighbor(manifest, 'https://wrens.example')).toBe(false)
  })

  it('refuses something that is not a manifest', () => {
    expect(() => decodeManifest({ v: 0, name: 'x' })).toThrow()
  })
})

describe('the catalog', () => {
  it('decodes the fixture', () => {
    const catalog = decodeCatalog(fixtures['catalog'])
    expect(catalogTracks(catalog).map(track => track._tag)).toEqual([
      'Playable',
      'ComingSoon',
      'Playable',
    ])
  })

  it('decodes a catalog from a site older than v0.4', () => {
    const [first] = catalogTracks(decodeCatalog(fixtures['catalogV03']))
    expect(first).toMatchObject({ _tag: 'Playable', songId: 'song-3' })
    expect(first !== undefined && 'maybeReleasedAt' in first).toBe(false)
  })
})

describe('the band page', () => {
  it('decodes the profile a v0.4 site sends, with the photo made absolute', () => {
    const { profile } = decodeCatalog(fixtures['catalogBandPage'])
    expect(profile.bio).toBe('Three friends, one van, a lot of ferries.')
    expect(profile.links).toHaveLength(2)
    expect(photoUrlOf(profile, 'https://wrens.example')).toBe(
      'https://wrens.example/api/photos/photo-1',
    )
  })

  it('comes with Evolution and neighbors from v0.5', () => {
    const { profile } = decodeCatalog(fixtures['catalogV05'])
    expect(profile.links).toEqual([
      { label: '', url: 'https://instagram.com/wrens' },
    ])
    expect(photoUrlOf(profile, 'https://wrens.example')).toBe(
      'https://wrens.example/api/photos/photo-2',
    )
  })

  it('is absent from sites older than v0.4', () => {
    for (const name of ['catalog', 'catalogV03']) {
      const { profile } = decodeCatalog(fixtures[name])
      expect(profile.bio).toBeUndefined()
      expect(photoUrlOf(profile, 'https://wrens.example')).toBeNull()
    }
  })

  it('never makes a photo URL from anything but a web address', () => {
    const profile = (maybePhotoUrl: string | null) => ({
      name: 'x',
      tagline: '',
      maybePhotoUrl,
    })
    expect(photoUrlOf(profile(null), 'https://wrens.example')).toBeNull()
    expect(
      photoUrlOf(profile('javascript:alert(1)'), 'https://wrens.example'),
    ).toBeNull()
    expect(
      photoUrlOf(profile('https://cdn.example/p.jpg'), 'https://wrens.example'),
    ).toBe('https://cdn.example/p.jpg')
  })
})

describe('evolution', () => {
  it('decodes a v0.5 catalog, oldest take first with the primary marked', () => {
    const catalog = decodeCatalog(fixtures['catalogV05'])
    const [harbor, teaser, single] = catalogTracks(catalog)
    expect(
      evolutionOf(harbor!).map(take => [take.number, take.isPrimary]),
    ).toEqual([
      [1, false],
      [3, true],
    ])
    expect(evolutionOf(teaser!)).toEqual([])
    expect(evolutionOf(single!)).toEqual([])
    expect(catalog.neighbors).toHaveLength(2)
  })

  it('is empty for catalogs from older sites', () => {
    for (const name of ['catalog', 'catalogV03', 'catalogBandPage']) {
      const catalog = decodeCatalog(fixtures[name])
      expect(catalogTracks(catalog).flatMap(evolutionOf)).toEqual([])
      expect(catalog.neighbors).toBeUndefined()
    }
  })
})

describe('normalizeOrigin', () => {
  it.each([
    ['mara.band', 'https://mara.band'],
    ['  https://Mara.Band/listen/song-1?x=1  ', 'https://mara.band'],
    ['http://localhost:1337/', 'http://localhost:1337'],
    ['https://lowtide.workers.dev', 'https://lowtide.workers.dev'],
  ])('reads %s as %s', (input, origin) => {
    expect(normalizeOrigin(input)).toEqual(Option.some(origin))
  })

  it.each([
    '',
    '   ',
    'ftp://mara.band',
    'javascript:alert(1)',
    'https://user:pass@mara.band',
    'https://',
  ])('refuses %j', input => {
    expect(normalizeOrigin(input)).toEqual(Option.none())
  })
})

const site = (
  origin: string,
  name: string,
  neighbors: ReadonlyArray<string>,
): Manifest => ({
  v: 1,
  name,
  tagline: '',
  url: origin,
  catalog: `${origin}/api/catalog`,
  feed: `${origin}/feed.xml`,
  neighbors: neighbors.map(neighbor => ({
    origin: neighbor,
    name: `listed ${neighbor}`,
  })),
  evolution: false,
  software: { name: 'audetic-takes', version: '0.5.0' },
})

describe('walkNeighbors', () => {
  // a ↔ b, a → c (down), b → d, d → e (three hops from a), d → a.
  const sites: Record<string, Manifest> = {
    'https://a.example': site('https://a.example', 'A', [
      'https://b.example',
      'c.example',
    ]),
    'https://b.example': site('https://b.example', 'B', [
      'https://a.example/',
      'https://d.example',
    ]),
    'https://d.example': site('https://d.example', 'D', [
      'https://e.example',
      'https://a.example',
    ]),
    'https://e.example': site('https://e.example', 'E', []),
  }
  const walk = (hops?: number) => {
    const reads: Array<string> = []
    const exploration = Effect.runSync(
      walkNeighbors({
        from: ['a.example'],
        ...(hops === undefined ? {} : { hops }),
        readManifest: origin => {
          reads.push(origin)
          const manifest = sites[origin]
          return manifest === undefined
            ? Effect.fail('unreachable')
            : Effect.succeed(manifest)
        },
      }),
    )
    return { exploration, reads }
  }

  it('finds sites two hops out, nearest first, reading each manifest once', () => {
    const { exploration, reads } = walk()
    expect(
      exploration.sites.map(found => [found.origin, found.hops, found.name]),
    ).toEqual([
      ['https://a.example', 0, 'A'],
      ['https://b.example', 1, 'B'],
      ['https://c.example', 1, 'listed c.example'],
      ['https://d.example', 2, 'listed https://d.example'],
    ])
    expect(reads.sort()).toEqual([
      'https://a.example',
      'https://b.example',
      'https://c.example',
    ])
    expect(exploration.unreachable).toEqual(['https://c.example'])
  })

  it('marks neighbors that list each other', () => {
    const { exploration } = walk()
    const byOrigin = new Map(
      exploration.sites.map(found => [found.origin, found]),
    )
    expect(byOrigin.get('https://b.example')?.mutualWith).toEqual([
      'https://a.example',
    ])
    expect(byOrigin.get('https://a.example')?.listedBy).toEqual([
      'https://b.example',
    ])
    expect(byOrigin.get('https://c.example')?.mutualWith).toEqual([])
  })

  it('goes as far as asked and never loops', () => {
    const { exploration } = walk(5)
    expect(exploration.sites.map(found => found.origin)).toEqual([
      'https://a.example',
      'https://b.example',
      'https://c.example',
      'https://d.example',
      'https://e.example',
    ])
    expect(
      exploration.sites.find(found => found.origin === 'https://a.example')
        ?.listedBy,
    ).toEqual(['https://b.example', 'https://d.example'])
  })

  it('reads nothing when asked to go no hops', () => {
    const { exploration, reads } = walk(0)
    expect(reads).toEqual([])
    expect(exploration.sites.map(found => found.origin)).toEqual([
      'https://a.example',
    ])
  })

  it('counts a site whose read throws or dies as unreachable, and goes on', () => {
    const exploration = Effect.runSync(
      walkNeighbors({
        from: ['a.example', 'boom.example', 'die.example'],
        readManifest: origin => {
          if (origin === 'https://boom.example') {
            throw new Error('boom')
          }
          const manifest = sites[origin]
          return origin === 'https://die.example'
            ? Effect.die('dead')
            : manifest === undefined
              ? Effect.fail('unreachable')
              : Effect.succeed(manifest)
        },
      }),
    )
    expect([...exploration.unreachable].sort()).toEqual([
      'https://boom.example',
      'https://c.example',
      'https://die.example',
    ])
    expect(
      exploration.sites.some(found => found.origin === 'https://b.example'),
    ).toBe(true)
  })

  it('keeps names short and plain', () => {
    const exploration = Effect.runSync(
      walkNeighbors({
        from: ['loud.example'],
        hops: 1,
        readManifest: () =>
          Effect.succeed({
            ...site('https://loud.example', 'x', ['https://quiet.example']),
            name: `Loud\u202E${'!'.repeat(300)}`,
            neighbors: [{ origin: 'https://quiet.example', name: '\u0007' }],
          }),
      }),
    )
    const [loud, quiet] = exploration.sites
    expect(loud?.name).toHaveLength(100)
    expect(loud?.name).not.toContain('\u202E')
    expect(quiet?.name).toBe('https://quiet.example')
  })
})

describe('siteName', () => {
  it('makes a name one plain line of at most 100 characters', () => {
    expect(siteName('  Mara\n\tBand ', 'x')).toBe('Mara Band')
    expect(siteName('\u2066\u0000', 'https://mara.band')).toBe(
      'https://mara.band',
    )
    expect([...siteName('🎸'.repeat(150), 'x')]).toHaveLength(100)
  })
})

describe('links', () => {
  it('encode ids into paths', () => {
    expect(songPagePath('a/b')).toBe('/listen/a%2Fb')
    expect(songAudioPath('song-1')).toBe('/listen/song-1/audio')
    expect(takeAudioPath('take 1')).toBe('/api/takes/take%201/audio')
  })

  it('collect a site or a song in Tapes', () => {
    expect(collectSiteUrl(DEFAULT_TAPES_URL, 'https://wrens.example')).toBe(
      'https://tapes.audetic.link/c?site=https%3A%2F%2Fwrens.example',
    )
    expect(
      collectSongUrl('https://tapes.example/', 'https://wrens.example', 's1'),
    ).toBe('https://tapes.example/c?site=https%3A%2F%2Fwrens.example&song=s1')
    expect(
      collectSongUrlFrom(
        collectSiteUrl(DEFAULT_TAPES_URL, 'https://wrens.example'),
        'song 2',
      ),
    ).toBe(
      'https://tapes.audetic.link/c?site=https%3A%2F%2Fwrens.example&song=song+2',
    )
  })

  it('collect a song’s Evolution tape in Tapes', () => {
    const expected =
      'https://tapes.audetic.link/c?site=https%3A%2F%2Fwrens.example&song=s1&tape=evolution'
    expect(
      collectEvolutionUrl(DEFAULT_TAPES_URL, 'https://wrens.example', 's1'),
    ).toBe(expected)
    expect(
      collectEvolutionUrlFrom(
        collectSiteUrl(DEFAULT_TAPES_URL, 'https://wrens.example'),
        's1',
      ),
    ).toBe(expected)
  })

  it('find a site’s manifest', () => {
    expect(manifestUrl('https://wrens.example')).toBe(
      'https://wrens.example/.well-known/audetic.json',
    )
  })
})
