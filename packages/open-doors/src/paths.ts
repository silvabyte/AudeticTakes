// Where an Audetic Takes site serves its Open Doors, and the Audetic Tapes
// links that collect a site or one of its songs. Paths are relative to the
// site's origin; a site is identified by its origin alone.

export const SOFTWARE_NAME = 'audetic-takes'

export const manifestPath = '/.well-known/audetic.json'
export const catalogPath = '/api/catalog'
export const feedPath = '/feed.xml'

export const songPagePrefix = '/listen/'

export const songPagePath = (songId: string): string =>
  `${songPagePrefix}${encodeURIComponent(songId)}`

// The stable audio URL of a song: whatever its primary take is right now.
export const songAudioPath = (songId: string): string =>
  `${songPagePath(songId)}/audio`

export const takeAudioPath = (takeId: string): string =>
  `/api/takes/${encodeURIComponent(takeId)}/audio`

// AUDETIC TAPES

// The fan app Mat runs. A site can point its Collect links elsewhere.
export const DEFAULT_TAPES_URL = 'https://tapes.audetic.link'

export const collectPath = '/c'

const collectUrl = (
  tapesUrl: string,
  params: Readonly<Record<string, string>>,
): string => {
  const url = new URL(collectPath, tapesUrl)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return url.href
}

// Opens Tapes on a site, ready to follow it.
export const collectSiteUrl = (tapesUrl: string, siteOrigin: string): string =>
  collectUrl(tapesUrl, { site: siteOrigin })

// Opens Tapes on one song of a site, ready to save it.
export const collectSongUrl = (
  tapesUrl: string,
  siteOrigin: string,
  songId: string,
): string => collectUrl(tapesUrl, { site: siteOrigin, song: songId })

// Opens Tapes on a song's Evolution tape, ready to collect it.
export const collectEvolutionUrl = (
  tapesUrl: string,
  siteOrigin: string,
  songId: string,
): string =>
  collectUrl(tapesUrl, { site: siteOrigin, song: songId, tape: 'evolution' })

// Narrows a site's collect link (as a catalog's `maybeCollectUrl` gives it)
// to one of its songs.
export const collectSongUrlFrom = (
  siteCollectUrl: string,
  songId: string,
): string => {
  const url = new URL(siteCollectUrl)
  url.searchParams.set('song', songId)
  return url.href
}

// Narrows a site's collect link to one song's Evolution tape.
export const collectEvolutionUrlFrom = (
  siteCollectUrl: string,
  songId: string,
): string => {
  const url = new URL(collectSongUrlFrom(siteCollectUrl, songId))
  url.searchParams.set('tape', 'evolution')
  return url.href
}

// Where a site's manifest is.
export const manifestUrl = (siteOrigin: string): string =>
  new URL(manifestPath, siteOrigin).href
