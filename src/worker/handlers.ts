import { Array, Effect, Layer, Option, Order, String } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'

import { AudeticApi, Invalid, NotFound } from '../shared/api'
import {
  type Catalog,
  PublicTrack,
  type PublicTrack as PublicTrackType,
  type Song,
  type Take,
} from '../shared/domain'
import {
  currentViewer,
  joinAsFan,
  requireArtist,
  signIn,
  signOut,
} from './auth'
import { Store } from './store'

const requireTitle = (title: string, what: string) => {
  const trimmed = String.trim(title)
  return String.isEmpty(trimmed)
    ? Effect.fail(new Invalid({ message: `${what} needs a title.` }))
    : Effect.succeed(trimmed)
}

const orNotFound =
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

// CATALOG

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
  return Option.flatMap(song.maybePrimaryTakeId, primaryTakeId =>
    Option.map(
      Array.findFirst(takes, take => take.id === primaryTakeId),
      take =>
        PublicTrack.Playable({
          songId: song.id,
          takeId: take.id,
          title: song.title,
          maybeDurationMs: take.maybeDurationMs,
        }),
    ),
  )
}

const byTrackNumber = Order.mapInput(Order.Number, (song: Song) =>
  Option.getOrElse(song.maybeTrackNumber, () => 0),
)

const byCreatedAt = Order.mapInput(Order.Number, (song: Song) => song.createdAt)

const buildCatalog = Effect.gen(function* () {
  const store = yield* Store
  const [profile, songs, takes, albums] = yield* Effect.all(
    [store.profile, store.listSongs, store.listAllTakes, store.listAlbums],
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

  const catalog: Catalog = { profile, albums: publicAlbums, singles }
  return catalog
})

// GROUPS

const SessionHandlers = HttpApiBuilder.group(AudeticApi, 'session', handlers =>
  handlers
    .handle('current', () => currentViewer)
    .handle('signIn', ({ payload }) =>
      signIn(payload.username, payload.password),
    )
    .handle('signOut', () => signOut)
    .handle('joinAsFan', ({ payload }) => joinAsFan(payload)),
)

const PublicHandlers = HttpApiBuilder.group(AudeticApi, 'public', handlers =>
  handlers.handle('catalog', () => buildCatalog),
)

const StudioHandlers = HttpApiBuilder.group(AudeticApi, 'studio', handlers =>
  handlers
    .handle('library', () =>
      requireArtist.pipe(Effect.andThen(Store.use(store => store.library))),
    )
    .handle('createSong', ({ payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const title = yield* requireTitle(payload.title, 'A song')
        return yield* store.createSong(title)
      }),
    )
    .handle('song', ({ params }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const song = yield* orNotFound('song')(store.findSong(params.songId))
        const [takes, lyricVersions, albums] = yield* Effect.all(
          [
            store.takesForSong(song.id),
            store.lyricVersions(song.id),
            store.listAlbums,
          ],
          { concurrency: 'unbounded' },
        )
        return { song, takes, lyricVersions, albums }
      }),
    )
    .handle('updateSong', ({ params, payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const title =
          payload.title === undefined
            ? undefined
            : yield* requireTitle(payload.title, 'A song')

        if (payload.primaryTakeId !== undefined) {
          const primaryTakeId = payload.primaryTakeId
          const takes = yield* store.takesForSong(params.songId)
          if (!Array.some(takes, take => take.id === primaryTakeId)) {
            return yield* new Invalid({
              message: 'The primary take must belong to this song.',
            })
          }
        }
        if (payload.maybeAlbumId !== undefined) {
          const maybeAlbumId = payload.maybeAlbumId
          if (Option.isSome(maybeAlbumId)) {
            yield* orNotFound('album')(store.findAlbum(maybeAlbumId.value))
          }
        }

        return yield* orNotFound('song')(
          store.updateSong(params.songId, {
            ...(title === undefined ? {} : { title }),
            ...(payload.status === undefined ? {} : { status: payload.status }),
            ...(payload.maybeAlbumId === undefined
              ? {}
              : { maybeAlbumId: payload.maybeAlbumId }),
            ...(payload.primaryTakeId === undefined
              ? {}
              : { primaryTakeId: payload.primaryTakeId }),
          }),
        )
      }),
    )
    .handle('deleteSong', ({ params }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const isDeleted = yield* store.deleteSong(params.songId)
        if (!isDeleted) {
          return yield* new NotFound({ resource: 'song' })
        }
      }),
    )
    .handle('saveLyrics', ({ params, payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        yield* orNotFound('song')(store.findSong(params.songId))
        return yield* store.saveLyrics(params.songId, payload.body)
      }),
    )
    .handle('updateTake', ({ params, payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const maybeLabel = Option.filter(
          Option.map(payload.maybeLabel, String.trim),
          String.isNonEmpty,
        )
        return yield* orNotFound('take')(
          store.labelTake(params.takeId, maybeLabel),
        )
      }),
    )
    .handle('deleteTake', ({ params }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const isDeleted = yield* store.deleteTake(params.takeId)
        if (!isDeleted) {
          return yield* new NotFound({ resource: 'take' })
        }
      }),
    )
    .handle('createAlbum', ({ payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const title = yield* requireTitle(payload.title, 'An album')
        return yield* store.createAlbum(title)
      }),
    )
    .handle('renameAlbum', ({ params, payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const title = yield* requireTitle(payload.title, 'An album')
        return yield* orNotFound('album')(
          store.renameAlbum(params.albumId, title),
        )
      }),
    )
    .handle('updateProfile', ({ payload }) =>
      Effect.gen(function* () {
        yield* requireArtist
        const store = yield* Store
        const name = String.trim(payload.name)
        if (String.isEmpty(name)) {
          return yield* new Invalid({
            message: 'Your artist name cannot be empty.',
          })
        }
        return yield* store.saveProfile({
          name,
          tagline: String.trim(payload.tagline),
        })
      }),
    )
    .handle('fans', () =>
      requireArtist.pipe(Effect.andThen(Store.use(store => store.listFans))),
    ),
)

export const ApiHandlers = Layer.mergeAll(
  SessionHandlers,
  PublicHandlers,
  StudioHandlers,
)
