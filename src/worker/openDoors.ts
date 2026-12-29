// Open Doors: the public reads other apps make of this site. Audetic Tapes
// (the fan app), podcast apps and anything else can read the manifest, the
// catalog, the feed and public audio from another origin. The contract lives
// in packages/open-doors; this file serves it.
//
// Cross-origin reads get `Access-Control-Allow-Origin: *` and never
// `Allow-Credentials`, so a browser never sends the artist's cookie along and
// never shows another site anything the public can't already see. Audio gets
// the headers only when Studio.takeVisibility says the take is public (the
// primary take of a released song, or one shared in its Evolution); a
// response the artist's session, agent key or a signed link authorized gets
// none.

import { Array, Effect, Layer, Option, Order, Schema } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import {
  MANIFEST_VERSION,
  type Manifest,
  SOFTWARE_NAME,
  catalogPath,
  feedPath,
  manifestPath,
  songPagePath,
  songPagePrefix,
  takeAudioPath,
} from '@audetic/open-doors'

import packageJson from '../../package.json' with { type: 'json' }
import {
  type Catalog,
  PublicTrack,
  SongId,
  type Take,
  type TakeId,
  publicTracks,
} from '../shared/domain'
import { linkOrigin, requestOrigin } from './requestOrigin'
import { Store } from './store'
import * as Studio from './studio'

export const softwareVersion: string = packageJson.version

// CORS

export const publicCorsHeaders: Readonly<Record<string, string>> = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers':
    'Content-Length, Content-Range, Accept-Ranges, ETag',
}

const preflightHeaders: Readonly<Record<string, string>> = {
  ...publicCorsHeaders,
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Range',
  'access-control-max-age': '86400',
}

const SONG_AUDIO_PATTERN = new RegExp(
  `^${songPagePrefix}[^/]+/audio$`.replaceAll('/', '\\/'),
)
const TAKE_AUDIO_PATTERN = /^\/api\/takes\/[^/]+\/audio$/

// The paths another origin may read. Only these answer a CORS preflight.
export const isOpenDoorsPath = (pathname: string): boolean =>
  pathname === manifestPath ||
  pathname === catalogPath ||
  pathname === feedPath ||
  SONG_AUDIO_PATTERN.test(pathname) ||
  TAKE_AUDIO_PATTERN.test(pathname)

// NOTE: Browsers preflight a cross-origin Range read in some cases. The
// preflight only says which headers may be sent; whether the real response
// carries Access-Control-Allow-Origin is still decided per response, so
// answering it for a private take reveals nothing.
export const preflightResponse = (): Response =>
  new Response(null, { status: 204, headers: preflightHeaders })

export const withPublicCors = (response: Response): Response => {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(publicCorsHeaders)) {
    headers.set(name, value)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

// HELPERS

const notFound = HttpServerResponse.jsonUnsafe(
  { error: 'Not found.' },
  { status: 404 },
)

// MANIFEST

export const manifestFor = (catalog: Catalog, origin: string): Manifest => ({
  v: MANIFEST_VERSION,
  name: catalog.profile.name,
  tagline: catalog.profile.tagline,
  url: origin,
  catalog: `${origin}${catalogPath}`,
  feed: `${origin}${feedPath}`,
  friends: catalog.friends,
  evolution: Array.some(publicTracks(catalog), track =>
    PublicTrack.match(track, {
      Playable: ({ evolution }) => Array.isReadonlyArrayNonEmpty(evolution),
      ComingSoon: () => false,
    }),
  ),
  software: { name: SOFTWARE_NAME, version: softwareVersion },
})

const serveManifest = Effect.gen(function* () {
  const origin = yield* linkOrigin
  const manifest = manifestFor(yield* Studio.catalog(origin), origin)
  return HttpServerResponse.jsonUnsafe(manifest, {
    headers: { ...publicCorsHeaders, 'cache-control': 'public, max-age=3600' },
  })
})

// FEED
// NOTE: RSS 2.0 with the iTunes and Podcasting 2.0 namespaces, so podcast apps
// can follow the artist. One item per released song; its enclosure is the
// primary take. Its GUID names only the song, so it stays the same when the
// primary take changes, and when the artist sets or changes SITE_DOMAIN.

export interface FeedItem {
  readonly songId: SongId
  readonly title: string
  readonly maybeAlbumTitle: Option.Option<string>
  readonly takeId: TakeId
  readonly mimeType: string
  readonly sizeBytes: number
  readonly maybeDurationMs: Option.Option<number>
  readonly maybeReleasedAt: Option.Option<number>
}

const byNewestRelease = Order.flip(
  Order.mapInput(Order.Number, (item: FeedItem): number =>
    Option.getOrElse(item.maybeReleasedAt, () => 0),
  ),
)

export const feedItems = (
  catalog: Catalog,
  takes: ReadonlyArray<Take>,
): ReadonlyArray<FeedItem> => {
  const toItems = (
    tracks: ReadonlyArray<PublicTrack>,
    maybeAlbumTitle: Option.Option<string>,
  ) =>
    Array.getSomes(
      Array.map(tracks, track =>
        track._tag === 'Playable'
          ? Option.map(
              Array.findFirst(takes, take => take.id === track.takeId),
              (take): FeedItem => ({
                songId: track.songId,
                title: track.title,
                maybeAlbumTitle,
                takeId: take.id,
                mimeType: take.mimeType,
                sizeBytes: take.sizeBytes,
                maybeDurationMs: take.maybeDurationMs,
                maybeReleasedAt: track.maybeReleasedAt,
              }),
            )
          : Option.none(),
      ),
    )
  return Array.sort(
    [
      ...Array.flatMap(catalog.albums, ({ album, tracks }) =>
        toItems(tracks, Option.some(album.title)),
      ),
      ...toItems(catalog.singles, Option.none()),
    ],
    byNewestRelease,
  )
}

// NOTE: XML 1.0 forbids most control characters and lone surrogates, even
// escaped: one pasted into a song title would make the whole feed unreadable.
const FORBIDDEN_IN_XML =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu

const escapeXml = (value: string): string =>
  value
    .replace(FORBIDDEN_IN_XML, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

const element = (name: string, text: string): string =>
  `<${name}>${escapeXml(text)}</${name}>`

const rfc822 = (epochMs: number): string => new Date(epochMs).toUTCString()

export const renderFeed = (
  catalog: Catalog,
  items: ReadonlyArray<FeedItem>,
  origin: string,
): string => {
  const artist = catalog.profile.name
  const description =
    catalog.profile.tagline === ''
      ? `Music by ${artist}`
      : catalog.profile.tagline
  const imageUrl = `${origin}/icons/icon-512.png`
  const maybeLatest = Array.reduce(
    Array.getSomes(Array.map(items, item => item.maybeReleasedAt)),
    Option.none<number>(),
    (latest, releasedAt) =>
      Option.some(
        Math.max(
          releasedAt,
          Option.getOrElse(latest, () => 0),
        ),
      ),
  )

  const itemXml = (item: FeedItem): string => {
    const songUrl = `${origin}${songPagePath(item.songId)}`
    const about = Option.match(item.maybeAlbumTitle, {
      onNone: () => `“${item.title}” by ${artist}.`,
      onSome: album => `“${item.title}” by ${artist}, from ${album}.`,
    })
    return [
      '    <item>',
      `      ${element('title', item.title)}`,
      `      ${element('link', songUrl)}`,
      `      <guid isPermaLink="false">${escapeXml(`audetic-takes:song:${item.songId}`)}</guid>`,
      `      ${element('description', about)}`,
      ...Option.match(item.maybeReleasedAt, {
        onNone: () => [],
        onSome: releasedAt => [
          `      ${element('pubDate', rfc822(releasedAt))}`,
        ],
      }),
      `      <enclosure url="${escapeXml(`${origin}${takeAudioPath(item.takeId)}`)}" length="${item.sizeBytes}" type="${escapeXml(item.mimeType)}" />`,
      ...Option.match(item.maybeDurationMs, {
        onNone: () => [],
        onSome: durationMs => [
          `      ${element('itunes:duration', `${Math.round(durationMs / 1000)}`)}`,
        ],
      }),
      '    </item>',
    ].join('\n')
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    ${element('title', artist)}`,
    `    ${element('link', `${origin}/`)}`,
    `    ${element('description', description)}`,
    `    <atom:link href="${escapeXml(`${origin}${feedPath}`)}" rel="self" type="application/rss+xml" />`,
    `    ${element('generator', `Audetic Takes ${softwareVersion}`)}`,
    ...Option.match(maybeLatest, {
      onNone: () => [],
      onSome: latest => [`    ${element('lastBuildDate', rfc822(latest))}`],
    }),
    `    ${element('podcast:medium', 'music')}`,
    `    ${element('itunes:author', artist)}`,
    `    <itunes:image href="${escapeXml(imageUrl)}" />`,
    '    <itunes:category text="Music" />',
    `    ${element('itunes:explicit', 'false')}`,
    '    <image>',
    `      ${element('url', imageUrl)}`,
    `      ${element('title', artist)}`,
    `      ${element('link', `${origin}/`)}`,
    '    </image>',
    ...Array.map(items, itemXml),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}

const serveFeed = Effect.gen(function* () {
  const origin = yield* linkOrigin
  const store = yield* Store
  const [catalog, takes] = yield* Effect.all(
    [Studio.catalog(origin), store.listAllTakes],
    { concurrency: 'unbounded' },
  )
  return HttpServerResponse.text(
    renderFeed(catalog, feedItems(catalog, takes), origin),
    {
      contentType: 'application/rss+xml; charset=utf-8',
      headers: { ...publicCorsHeaders, 'cache-control': 'public, max-age=900' },
    },
  )
})

// SONG AUDIO
// NOTE: A stable URL for a released song's audio, whatever its primary take
// is today. It redirects to the take, whose own URL can be cached far longer;
// the redirect itself is cached only briefly, so a new primary take reaches
// listeners soon.

const serveSongAudio = Effect.gen(function* () {
  const { songId } = yield* HttpRouter.schemaPathParams(
    Schema.Struct({ songId: SongId }),
  )
  const store = yield* Store
  const origin = yield* requestOrigin
  const maybePublicTakeId = Option.flatMap(
    yield* store.findSong(songId),
    song =>
      song.status === 'Released' ? song.maybePrimaryTakeId : Option.none(),
  )
  return Option.match(maybePublicTakeId, {
    onNone: () => notFound,
    onSome: takeId =>
      HttpServerResponse.redirect(`${origin}${takeAudioPath(takeId)}`, {
        status: 302,
        headers: {
          ...publicCorsHeaders,
          'cache-control': 'public, max-age=300',
        },
      }),
  })
}).pipe(Effect.catchTag('SchemaError', () => Effect.succeed(notFound)))

export const songAudioRoute = `${songPagePrefix}:songId/audio`

export const OpenDoorsRoutes = Layer.mergeAll(
  HttpRouter.add('GET', manifestPath, serveManifest),
  HttpRouter.add('GET', feedPath, serveFeed),
  HttpRouter.add('GET', songAudioRoute, serveSongAudio),
)
