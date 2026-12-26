import { describe, expect, it } from 'vitest'

import { fixtures } from './fixtures'
import {
  DEFAULT_TAPES_URL,
  catalogTracks,
  collectSiteUrl,
  collectSongUrl,
  collectSongUrlFrom,
  decodeCatalog,
  decodeManifest,
  isAudeticTakes,
  songAudioPath,
  songPagePath,
  takeAudioPath,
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
})
