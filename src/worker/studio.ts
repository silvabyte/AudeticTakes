// The artist's capabilities, shared by the JSON API handlers, the audio
// routes and the MCP tools. Callers check that the viewer is the artist; these
// functions hold the rules.

import {
  Array,
  Clock,
  Data,
  Duration,
  Effect,
  Match,
  Option,
  Order,
  Result,
  String,
} from 'effect'

import {
  DEFAULT_TAPES_URL,
  type Manifest,
  collectSiteUrl,
  decodeManifest,
  listsNeighbor,
  manifestUrl,
  normalizeOrigin,
  siteName,
  walkNeighbors,
} from '@audetic/open-doors'

import {
  Conflict,
  Invalid,
  MAX_PHOTO_BYTES,
  NotFound,
  type ProfileDraft,
  type SongChanges,
  type TakeChanges,
  type UploadedTake,
  songPagePath,
} from '../shared/api'
import {
  type AlbumId,
  type Catalog,
  MAX_BIO_LENGTH,
  MAX_COUNT_IN_SECONDS,
  MAX_LINER_NOTE_LENGTH,
  MAX_NEIGHBORS,
  PublicTrack,
  type PublicTrack as PublicTrackType,
  type RecorderSettings,
  type Song,
  type SongDetail,
  type SongId,
  type Take,
  TakeId,
  type TakeSource,
  findPublicTrack,
} from '../shared/domain'
import { fansCsvFileName, fansToCsv } from '../shared/fanCsv'
import { cleanLinks } from '../shared/links'
import { suggestionsFrom } from '../shared/neighborSuggestions'
import {
  evolutionOf,
  evolutionPreview,
  takeVisibility,
} from '../shared/visibility'
import { Env } from './env'
import { playableAudio, playbackMetadata } from './playableAudio'
import { readCapped } from './readCapped'
import { PHOTO_KEY_PREFIX, Store } from './store'

// HELPERS

export const requireTitle = (title: string, what: string) => {
  const trimmed = String.trim(title)
  return String.isEmpty(trimmed)
    ? Effect.fail(new Invalid({ message: `${what} needs a title.` }))
    : Effect.succeed(trimmed)
}

export const orNotFound =
  (resource: string) =>
  <A, E, R>(effect: Effect.Effect<Option.Option<A>, E, R>) =>
    effect.pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new NotFound({ resource })),
          onSome: Effect.succeed,
        }),
      ),
    )

// LIBRARY

export const library = Store.use(store => store.library)

export const songDetail = (songId: SongId) =>
  Effect.gen(function* () {
    const store = yield* Store
    const song = yield* orNotFound('song')(store.findSong(songId))
    const [takes, lyricVersions, albums] = yield* Effect.all(
      [
        store.takesForSong(song.id),
        store.lyricVersions(song.id),
        store.listAlbums,
      ],
      { concurrency: 'unbounded' },
    )
    const detail: SongDetail = { song, takes, lyricVersions, albums }
    return detail
  })

// SONGS

export const createSong = (title: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    return yield* store.createSong(yield* requireTitle(title, 'A song'))
  })

export const updateSong = (songId: SongId, changes: SongChanges) =>
  Effect.gen(function* () {
    const store = yield* Store
    const title =
      changes.title === undefined
        ? undefined
        : yield* requireTitle(changes.title, 'A song')

    if (changes.primaryTakeId !== undefined) {
      const primaryTakeId = changes.primaryTakeId
      const takes = yield* store.takesForSong(songId)
      if (!Array.some(takes, take => take.id === primaryTakeId)) {
        return yield* new Invalid({
          message: 'The primary take must belong to this song.',
        })
      }
    }
    if (changes.maybeAlbumId !== undefined) {
      const maybeAlbumId = changes.maybeAlbumId
      if (Option.isSome(maybeAlbumId)) {
        yield* orNotFound('album')(store.findAlbum(maybeAlbumId.value))
      }
    }

    return yield* orNotFound('song')(
      store.updateSong(songId, {
        ...(title === undefined ? {} : { title }),
        ...(changes.status === undefined ? {} : { status: changes.status }),
        ...(changes.maybeAlbumId === undefined
          ? {}
          : { maybeAlbumId: changes.maybeAlbumId }),
        ...(changes.primaryTakeId === undefined
          ? {}
          : { primaryTakeId: changes.primaryTakeId }),
      }),
    )
  })

export const deleteSong = (songId: SongId) =>
  Effect.gen(function* () {
    const store = yield* Store
    if (!(yield* store.deleteSong(songId))) {
      return yield* new NotFound({ resource: 'song' })
    }
  })

// LYRICS

export const saveLyrics = (songId: SongId, body: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    yield* orNotFound('song')(store.findSong(songId))
    return yield* store.saveLyrics(songId, body)
  })

// TAKES

export const findTake = (takeId: TakeId) =>
  orNotFound('take')(Store.use(store => store.findTake(takeId)))

const cleanText = (maybeText: Option.Option<string>): Option.Option<string> =>
  Option.filter(Option.map(maybeText, String.trim), String.isNonEmpty)

export const labelTake = (takeId: TakeId, maybeLabel: Option.Option<string>) =>
  Effect.gen(function* () {
    const store = yield* Store
    return yield* orNotFound('take')(
      store.labelTake(takeId, cleanText(maybeLabel)),
    )
  })

export const setLinerNote = (
  takeId: TakeId,
  maybeLinerNote: Option.Option<string>,
) =>
  Effect.gen(function* () {
    const store = yield* Store
    const maybeNote = cleanText(maybeLinerNote)
    if (Option.exists(maybeNote, note => note.length > MAX_LINER_NOTE_LENGTH)) {
      return yield* new Invalid({
        message: `A liner note is at most ${MAX_LINER_NOTE_LENGTH} characters.`,
      })
    }
    return yield* orNotFound('take')(store.setLinerNote(takeId, maybeNote))
  })

// Shares a take in its song's Evolution, or stops sharing it. Fans hear it
// only while the song is Released (see takeVisibility).
export const shareTake = (takeId: TakeId, isShared: boolean) =>
  orNotFound('take')(Store.use(store => store.shareTake(takeId, isShared)))

// Applies only the changes that were sent. A liner note that is too long
// fails before anything changes.
export const updateTake = (takeId: TakeId, changes: TakeChanges) =>
  Effect.gen(function* () {
    yield* findTake(takeId)
    if (changes.maybeLinerNote !== undefined) {
      yield* setLinerNote(takeId, changes.maybeLinerNote)
    }
    if (changes.maybeLabel !== undefined) {
      yield* labelTake(takeId, changes.maybeLabel)
    }
    if (changes.isShared !== undefined) {
      yield* shareTake(takeId, changes.isShared)
    }
    const { take } = yield* findTake(takeId)
    return take
  })

export const deleteTake = (takeId: TakeId) =>
  Effect.gen(function* () {
    const store = yield* Store
    if (!(yield* store.deleteTake(takeId))) {
      return yield* new NotFound({ resource: 'take' })
    }
  })

// EVOLUTION

// What fans hear of a song's Evolution, or will hear once it is Released.
export const songEvolution = (songId: SongId) =>
  Effect.map(songDetail(songId), ({ song, takes }) => ({
    songId: song.id,
    title: song.title,
    status: song.status,
    isPublic: song.status === 'Released',
    takes: evolutionPreview(song, takes),
  }))

// TAKE AUDIO

export const MAX_UPLOAD_BYTES = 95 * 1024 * 1024

export class UploadRejected extends Data.TaggedError('UploadRejected')<{
  readonly status: 400 | 413 | 415 | 502
  readonly message: string
}> {}

export const tooLarge = new UploadRejected({
  status: 413,
  message: 'Audio files are limited to 95 MB.',
})

const PLAYABLE_VIDEO_CONTAINERS = ['video/webm', 'video/mp4']

// The audio MIME type of a Content-Type header, without its parameters.
export const audioMimeType = (
  contentType: string | null | undefined,
): Option.Option<string> =>
  Option.filter(
    Option.map(Option.fromNullishOr(contentType), value =>
      String.trim(value.split(';')[0] ?? '').toLowerCase(),
    ),
    value =>
      value.startsWith('audio/') || PLAYABLE_VIDEO_CONTAINERS.includes(value),
  )

const MIME_TYPE_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
}

export const audioMimeTypeFromPath = (path: string): Option.Option<string> =>
  Option.fromUndefinedOr(
    MIME_TYPE_BY_EXTENSION[
      (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? '').toLowerCase()
    ],
  )

export interface TakeUpload {
  readonly maybeSongId: Option.Option<SongId>
  readonly maybeTitle: Option.Option<string>
  readonly mimeType: string | null | undefined
  readonly audio: ArrayBuffer | Uint8Array
  readonly source: TakeSource
  readonly maybeDurationMs: Option.Option<number>
  readonly maybeLabel: Option.Option<string>
}

// Stores a new take. It goes to `maybeSongId` when given, otherwise to a new
// song titled `maybeTitle` (or "Untitled idea"). The song's first take becomes
// its primary take.
export const addTake = (upload: TakeUpload) =>
  Effect.gen(function* () {
    const env = yield* Env
    const store = yield* Store

    const maybeMimeType = audioMimeType(upload.mimeType)
    if (Option.isNone(maybeMimeType)) {
      return yield* new UploadRejected({
        status: 415,
        message: 'Send an audio file (audio/* content type).',
      })
    }
    if (upload.audio.byteLength === 0) {
      return yield* new UploadRejected({
        status: 400,
        message: 'The audio file is empty.',
      })
    }
    if (upload.audio.byteLength > MAX_UPLOAD_BYTES) {
      return yield* tooLarge
    }

    const song = yield* Option.match(upload.maybeSongId, {
      onSome: songId => orNotFound('song')(store.findSong(songId)),
      onNone: () => {
        const title = String.trim(Option.getOrElse(upload.maybeTitle, () => ''))
        return store.createSong(String.isEmpty(title) ? 'Untitled idea' : title)
      },
    })

    const takeId = TakeId.make(crypto.randomUUID())
    const audioKey = `takes/${song.id}/${takeId}`
    const audio = playableAudio(
      maybeMimeType.value,
      upload.audio instanceof Uint8Array
        ? upload.audio
        : new Uint8Array(upload.audio),
    )
    yield* Effect.promise(() =>
      env.AUDIO.put(audioKey, audio.bytes, {
        httpMetadata: { contentType: maybeMimeType.value },
        customMetadata: playbackMetadata,
      }),
    )

    const take = yield* store.addTake({
      takeId,
      songId: song.id,
      source: upload.source,
      mimeType: maybeMimeType.value,
      sizeBytes: audio.bytes.byteLength,
      maybeDurationMs: Option.orElse(
        Option.map(upload.maybeDurationMs, Math.round),
        () => audio.maybeDurationMs,
      ),
      maybeLabel: Option.filter(
        Option.map(upload.maybeLabel, String.trim),
        String.isNonEmpty,
      ),
      audioKey,
    })
    const updatedSong = yield* store.findSong(song.id)
    const uploaded: UploadedTake = {
      song: Option.getOrElse(updatedSong, () => song),
      take,
    }
    return uploaded
  })

// ALBUMS

export const createAlbum = (title: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    return yield* store.createAlbum(yield* requireTitle(title, 'An album'))
  })

export const renameAlbum = (albumId: AlbumId, title: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    const trimmed = yield* requireTitle(title, 'An album')
    return yield* orNotFound('album')(store.renameAlbum(albumId, trimmed))
  })

// PROFILE

export const profile = Store.use(store => store.profile)

export const updateProfile = (draft: ProfileDraft) =>
  Effect.gen(function* () {
    const store = yield* Store
    const name = String.trim(draft.name)
    if (String.isEmpty(name)) {
      return yield* new Invalid({
        message: 'Your artist name cannot be empty.',
      })
    }
    const current = yield* store.profile
    const bio = draft.bio === undefined ? current.bio : String.trim(draft.bio)
    if (bio.length > MAX_BIO_LENGTH) {
      return yield* new Invalid({
        message: `Keep the bio under ${MAX_BIO_LENGTH} characters (it has ${bio.length}).`,
      })
    }
    const links = yield* Result.match(
      draft.links === undefined
        ? Result.succeed(current.links)
        : cleanLinks(draft.links),
      {
        onSuccess: Effect.succeed,
        onFailure: message => Effect.fail(new Invalid({ message })),
      },
    )
    return yield* store.saveProfile({
      name,
      tagline: String.trim(draft.tagline),
      bio,
      links,
    })
  })

// PROFILE PHOTO
// NOTE: The browser shrinks a photo (about 1600 px) before sending it, but
// agents may not, hence the cap. The type is read from the file's first
// bytes, so what is served is always the image it claims to be.

const sniffImageType = (bytes: Uint8Array): Option.Option<string> => {
  const startsWith = (offset: number, signature: ReadonlyArray<number>) =>
    signature.every((byte, index) => bytes[offset + index] === byte)
  if (startsWith(0, [0xff, 0xd8, 0xff])) {
    return Option.some('image/jpeg')
  }
  if (startsWith(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return Option.some('image/png')
  }
  if (
    startsWith(0, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return Option.some('image/webp')
  }
  return Option.none()
}

export const photoTooLarge = new UploadRejected({
  status: 413,
  message: `Photos are limited to ${MAX_PHOTO_BYTES / 1024 / 1024} MB. Use a smaller image (about 1600 pixels wide is plenty).`,
})

const deleteStoredPhoto = (maybeKey: Option.Option<string>) =>
  Effect.gen(function* () {
    const env = yield* Env
    if (Option.isSome(maybeKey)) {
      const key = maybeKey.value
      yield* Effect.tryPromise(() => env.AUDIO.delete(key)).pipe(
        Effect.catchCause(cause =>
          Effect.logWarning('Could not delete the old photo', cause),
        ),
      )
    }
  })

// Stores a new band photo and makes it the profile's photo. The old one is
// deleted.
export const setPhoto = (bytes: Uint8Array) =>
  Effect.gen(function* () {
    const env = yield* Env
    const store = yield* Store
    if (bytes.byteLength === 0) {
      return yield* new UploadRejected({
        status: 400,
        message: 'The image file is empty.',
      })
    }
    if (bytes.byteLength > MAX_PHOTO_BYTES) {
      return yield* photoTooLarge
    }
    const maybeType = sniffImageType(bytes)
    if (Option.isNone(maybeType)) {
      return yield* new UploadRejected({
        status: 415,
        message: 'Send a JPEG, PNG or WebP image.',
      })
    }
    const key = `${PHOTO_KEY_PREFIX}${crypto.randomUUID()}`
    yield* Effect.promise(() =>
      env.AUDIO.put(key, bytes, {
        httpMetadata: { contentType: maybeType.value },
      }),
    )
    const previousKey = yield* store.photoKey
    const saved = yield* store.savePhotoKey(Option.some(key))
    yield* deleteStoredPhoto(previousKey)
    return saved
  })

export const removePhoto = Effect.gen(function* () {
  const store = yield* Store
  const previousKey = yield* store.photoKey
  const saved = yield* store.savePhotoKey(Option.none())
  yield* deleteStoredPhoto(previousKey)
  return saved
})

// RECORDER

export const recorderSettings = Store.use(store => store.recorderSettings)

export const updateRecorderSettings = (next: RecorderSettings) =>
  Effect.gen(function* () {
    const store = yield* Store
    const { countInSeconds } = next
    if (
      !Number.isInteger(countInSeconds) ||
      countInSeconds < 0 ||
      countInSeconds > MAX_COUNT_IN_SECONDS
    ) {
      return yield* new Invalid({
        message: `The count-in is a whole number of seconds from 0 to ${MAX_COUNT_IN_SECONDS}.`,
      })
    }
    return yield* store.saveRecorderSettings({ countInSeconds })
  })

// FANS

export const listFans = Store.use(store => store.listFans)

export const fansCsv = Effect.gen(function* () {
  const store = yield* Store
  const [fans, profile, now] = yield* Effect.all(
    [store.listFans, store.profile, Clock.currentTimeMillis],
    { concurrency: 'unbounded' },
  )
  return {
    fileName: fansCsvFileName(profile.name, now),
    csv: fansToCsv(fans),
    fanCount: fans.length,
  }
})

// PUBLIC ACCESS
// NOTE: The rule for who may hear a take lives in ../shared/visibility.ts, so
// the studio can preview it exactly; everything here uses it through these
// names.

export {
  type TakeVisibility,
  evolutionOf,
  isPublic,
  takeVisibility,
} from '../shared/visibility'

// AUDETIC TAPES
// NOTE: TAPES_URL points the public page's Collect links at an Audetic Tapes.
// Unset or empty means Mat's Tapes, so an artist who merges an update without
// reading it still gets working links; `off` hides them.

export const resolveTapesUrl = (
  configured: string | undefined,
): Option.Option<string> => {
  const value = String.trim(configured ?? '')
  if (String.isEmpty(value)) {
    return Option.some(DEFAULT_TAPES_URL)
  }
  if (['off', 'none', 'false'].includes(value.toLowerCase())) {
    return Option.none()
  }
  return URL.canParse(value) && /^https?:$/.test(new URL(value).protocol)
    ? Option.some(value.replace(/\/+$/, ''))
    : Option.some(DEFAULT_TAPES_URL)
}

export const collectUrl = (origin: string) =>
  Effect.gen(function* () {
    const env = yield* Env
    return Option.map(resolveTapesUrl(env.TAPES_URL), tapesUrl =>
      collectSiteUrl(tapesUrl, origin),
    )
  })

// PUBLIC CATALOG

const toPublicTrack = (
  song: Song,
  takes: ReadonlyArray<Take>,
): Option.Option<PublicTrackType> => {
  if (song.status === 'Private') {
    return Option.none()
  }
  if (song.status === 'Shadow') {
    return Option.some(
      PublicTrack.ComingSoon({ songId: song.id, title: song.title }),
    )
  }
  return Option.map(
    Array.findFirst(takes, take => takeVisibility(song, take) === 'Primary'),
    take =>
      PublicTrack.Playable({
        songId: song.id,
        takeId: take.id,
        title: song.title,
        maybeDurationMs: take.maybeDurationMs,
        maybeReleasedAt: song.maybeReleasedAt,
        evolution: evolutionOf(song, takes),
      }),
  )
}

const byTrackNumber = Order.mapInput(Order.Number, (song: Song) =>
  Option.getOrElse(song.maybeTrackNumber, () => 0),
)

const byCreatedAt = Order.mapInput(Order.Number, (song: Song) => song.createdAt)

// `origin` is this site's own, such as https://wrens.example.
export const catalog = (origin: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    const [profile, songs, takes, albums, maybeCollectUrl, neighbors] =
      yield* Effect.all(
        [
          store.profile,
          store.listSongs,
          store.listAllTakes,
          store.listAlbums,
          collectUrl(origin),
          store.listNeighbors,
        ],
        { concurrency: 'unbounded' },
      )

    const publicTracks = (candidates: ReadonlyArray<Song>) =>
      Array.getSomes(
        Array.map(candidates, song =>
          toPublicTrack(
            song,
            Array.filter(takes, take => take.songId === song.id),
          ),
        ),
      )

    const publicAlbums = Array.getSomes(
      Array.map(albums, album => {
        const tracks = publicTracks(
          Array.sort(
            Array.filter(songs, song =>
              Option.contains(song.maybeAlbumId, album.id),
            ),
            byTrackNumber,
          ),
        )
        return Array.isReadonlyArrayNonEmpty(tracks)
          ? Option.some({ album, tracks })
          : Option.none()
      }),
    )

    const singles = publicTracks(
      Array.sort(
        Array.filter(songs, song => Option.isNone(song.maybeAlbumId)),
        Order.flip(byCreatedAt),
      ),
    )

    const result: Catalog = {
      profile,
      albums: publicAlbums,
      singles,
      maybeCollectUrl,
      neighbors: Array.map(neighbors, ({ origin, name }) => ({ origin, name })),
    }
    return result
  })

// SONG LINKS
// NOTE: What a song link shows the public: the song to play, a teaser, or
// nothing about it while it is private.

export type SongLinkShows = 'Playable' | 'ComingSoon' | 'NotPublic'

export const songLink = (songId: SongId, origin: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    const song = yield* orNotFound('song')(store.findSong(songId))
    const shows: SongLinkShows = Option.match(
      findPublicTrack(yield* catalog(origin), songId),
      { onNone: () => 'NotPublic', onSome: track => track._tag },
    )
    return {
      songId: song.id,
      title: song.title,
      url: `${origin}${songPagePath(song.id)}`,
      shows,
    }
  })

// NEIGHBORS
// NOTE: Adding or checking a neighbor reads its Open Doors manifest, so only
// sites that speak the contract can be neighbors, and the name shown is the
// one the neighbor gave itself. The read is I/O, not CPU, so it fits the free
// plan's budget. It is capped all the same, because the other end may be
// slow, huge or hostile: one deadline covers every redirect and the whole
// body, the body is read only up to MAX_MANIFEST_BYTES, and redirects are
// followed by hand, at most MAX_MANIFEST_REDIRECTS of them, since each one is
// a subrequest out of the Worker's per-request allowance.

const MANIFEST_TIMEOUT = Duration.seconds(8)
const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_MANIFEST_REDIRECTS = 3
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([
  301, 302, 303, 307, 308,
])

export class NeighborUnreadable extends Data.TaggedError('NeighborUnreadable')<{
  readonly message: string
}> {}

interface ReadManifest {
  readonly manifest: Manifest
  // Where the manifest really came from, after any redirect.
  readonly origin: string
}

const unreadable = (message: string) => new NeighborUnreadable({ message })

type FetchedManifest =
  | { readonly _tag: 'Body'; readonly url: string; readonly text: string }
  | { readonly _tag: 'Status'; readonly status: number }
  | { readonly _tag: 'TooLarge' }
  | { readonly _tag: 'TooManyRedirects' }
  | { readonly _tag: 'BadRedirect' }

const discard = async (response: Response): Promise<void> => {
  await response.body?.cancel().catch(() => undefined)
}

const fetchManifestText = async (
  url: string,
  redirectsLeft: number,
  signal: AbortSignal,
): Promise<FetchedManifest> => {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    redirect: 'manual',
    signal,
  })
  const location = response.headers.get('location')
  if (REDIRECT_STATUSES.has(response.status) && location !== null) {
    await discard(response)
    if (redirectsLeft === 0) {
      return { _tag: 'TooManyRedirects' }
    }
    if (!URL.canParse(location, url)) {
      return { _tag: 'BadRedirect' }
    }
    const next = new URL(location, url)
    return next.protocol === 'https:' || next.protocol === 'http:'
      ? fetchManifestText(next.href, redirectsLeft - 1, signal)
      : { _tag: 'BadRedirect' }
  }
  if (!response.ok) {
    await discard(response)
    return { _tag: 'Status', status: response.status }
  }
  if (
    Number(response.headers.get('content-length') ?? 0) > MAX_MANIFEST_BYTES
  ) {
    await discard(response)
    return { _tag: 'TooLarge' }
  }
  const body = await readCapped(response.body, MAX_MANIFEST_BYTES)
  return body._tag === 'TooLarge'
    ? body
    : { _tag: 'Body', url, text: new TextDecoder().decode(body.bytes) }
}

export const readManifest = (origin: string) =>
  Effect.gen(function* () {
    const fetched = yield* Effect.tryPromise({
      try: signal =>
        fetchManifestText(manifestUrl(origin), MAX_MANIFEST_REDIRECTS, signal),
      catch: () => unreadable(`Couldn’t reach ${origin}.`),
    }).pipe(
      Effect.timeout(MANIFEST_TIMEOUT),
      Effect.mapError(error =>
        error instanceof NeighborUnreadable
          ? error
          : unreadable(`${origin} took too long to answer.`),
      ),
    )
    const notAudetic = unreadable(
      `${origin} isn’t an Audetic site, or it needs to update Audetic Takes first.`,
    )
    return yield* Match.value(fetched).pipe(
      Match.tagsExhaustive({
        Status: ({ status }) =>
          Effect.fail(
            status === 404
              ? notAudetic
              : unreadable(`${origin} answered with an error (${status}).`),
          ),
        TooLarge: () => Effect.fail(notAudetic),
        TooManyRedirects: () =>
          Effect.fail(
            unreadable(
              `${origin} sends its address somewhere else too many times. Paste the address it ends up at.`,
            ),
          ),
        BadRedirect: () =>
          Effect.fail(
            unreadable(
              `${origin} sends its address somewhere that isn’t a web page.`,
            ),
          ),
        Body: ({ text, url }) =>
          Effect.map(
            Effect.try({
              try: () => decodeManifest(JSON.parse(text)),
              catch: () => notAudetic,
            }),
            (manifest): ReadManifest => ({
              manifest,
              origin: Option.getOrElse(normalizeOrigin(url), () => origin),
            }),
          ),
      }),
    )
  })

export const listNeighbors = Store.use(store => store.listNeighbors)

const listsAny = (manifest: Manifest, origins: ReadonlyArray<string>) =>
  Array.some(origins, origin => listsNeighbor(manifest, origin))

const sameSite = (left: string, right: string): boolean =>
  Option.exists(normalizeOrigin(left), origin =>
    Option.contains(normalizeOrigin(right), origin),
  )

// `url` is whatever the artist typed or pasted: a bare host, a site link or a
// song link. `ownOrigins` are this site's addresses (its own domain and the
// one the request came in on), which can't be its own neighbor.
export const addNeighbor = (url: string, ownOrigins: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const store = yield* Store
    const maybeOrigin = normalizeOrigin(url)
    if (Option.isNone(maybeOrigin)) {
      return yield* new Invalid({
        message: 'Paste the address of an Audetic site, such as mara.band.',
      })
    }
    const neighbors = yield* store.listNeighbors
    const refuse = (origin: string): Option.Option<Invalid | Conflict> =>
      Array.some(ownOrigins, own => sameSite(origin, own))
        ? Option.some(new Invalid({ message: 'That’s your own site.' }))
        : Array.some(neighbors, neighbor => sameSite(neighbor.origin, origin))
          ? Option.some(
              new Conflict({ message: 'That site is already a neighbor.' }),
            )
          : Option.none()
    const refusal = refuse(maybeOrigin.value)
    if (Option.isSome(refusal)) {
      return yield* refusal.value
    }
    if (neighbors.length >= MAX_NEIGHBORS) {
      return yield* new Invalid({
        message: `You can list up to ${MAX_NEIGHBORS} neighbors.`,
      })
    }
    const read = yield* readManifest(maybeOrigin.value).pipe(
      Effect.mapError(({ message }) => new Invalid({ message })),
    )
    const redirected = refuse(read.origin)
    if (read.origin !== maybeOrigin.value && Option.isSome(redirected)) {
      return yield* redirected.value
    }
    // NOTE: A site's manifest names the address it publishes, so this site
    // pasted by another of its addresses (its workers.dev one, say, while
    // Setup is open on its own domain) still reads as itself.
    if (Array.some(ownOrigins, own => sameSite(read.manifest.url, own))) {
      return yield* new Invalid({ message: 'That’s your own site.' })
    }
    const now = yield* Clock.currentTimeMillis
    const added = yield* store.addNeighbor(
      read.origin,
      {
        name: siteName(read.manifest.name, read.origin),
        verifiedAt: now,
        listsBack: listsAny(read.manifest, ownOrigins),
      },
      MAX_NEIGHBORS,
    )
    if (Option.isSome(added)) {
      return added.value
    }
    // NOTE: Something else added a neighbor while this one was being read.
    const latest = yield* store.listNeighbors
    return yield* latest.length >= MAX_NEIGHBORS
      ? new Invalid({
          message: `You can list up to ${MAX_NEIGHBORS} neighbors.`,
        })
      : new Conflict({ message: 'That site is already a neighbor.' })
  })

export const removeNeighbor = (origin: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    const neighbors = yield* store.listNeighbors
    const maybeNeighbor = Array.findFirst(neighbors, neighbor =>
      sameSite(neighbor.origin, origin),
    )
    if (Option.isNone(maybeNeighbor)) {
      return yield* new NotFound({ resource: 'neighbor' })
    }
    yield* store.removeNeighbor(maybeNeighbor.value.origin)
  })

// `origins` must name every neighbor exactly once, in the new order.
export const arrangeNeighbors = (origins: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const store = yield* Store
    const neighbors = yield* store.listNeighbors
    const ordered = Array.map(origins, origin =>
      Array.findFirst(neighbors, neighbor => sameSite(neighbor.origin, origin)),
    )
    const stored = Array.map(
      Array.getSomes(ordered),
      neighbor => neighbor.origin,
    )
    const isPermutation =
      Array.every(ordered, Option.isSome) &&
      new Set(stored).size === neighbors.length &&
      stored.length === neighbors.length
    if (!isPermutation) {
      return yield* new Invalid({
        message: 'List every neighbor exactly once, in the order you want.',
      })
    }
    yield* store.arrangeNeighbors(stored)
    return yield* store.listNeighbors
  })

// Sites the neighbors list that this site doesn't, read from each
// neighbor's manifest (one request per neighbor, like checkNeighbors).
// Setup finds the same in the browser; see ../neighborSuggestions.ts.
export const suggestNeighbors = (ownOrigins: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const store = yield* Store
    const neighbors = yield* store.listNeighbors
    const origins = Array.map(neighbors, neighbor => neighbor.origin)
    const exploration = yield* walkNeighbors({
      from: origins,
      readManifest: origin =>
        Effect.map(readManifest(origin), ({ manifest }) => manifest),
      hops: 1,
    })
    return {
      suggestions: suggestionsFrom(exploration, {
        ringHops: 1,
        excluded: [...ownOrigins, ...origins],
      }),
      unreachable: exploration.unreachable,
    }
  })

// Reads every neighbor's manifest again, to pick up new names and whether
// they list this site back. A neighbor that can't be read keeps what it had;
// its verifiedAt shows when it last answered.
export const checkNeighbors = (ownOrigins: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const store = yield* Store
    const neighbors = yield* store.listNeighbors
    yield* Effect.forEach(
      neighbors,
      neighbor =>
        readManifest(neighbor.origin).pipe(
          Effect.flatMap(read =>
            Effect.flatMap(Clock.currentTimeMillis, now =>
              store.recordNeighborCheck(neighbor.origin, {
                name: siteName(read.manifest.name, neighbor.name),
                verifiedAt: now,
                listsBack: listsAny(read.manifest, ownOrigins),
              }),
            ),
          ),
          Effect.catchTag('NeighborUnreadable', () => Effect.void),
        ),
      { concurrency: 4, discard: true },
    )
    return yield* store.listNeighbors
  })
