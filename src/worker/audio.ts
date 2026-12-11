import { Effect, Layer, Option, Schema, String } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

import { UploadedTake, takeUploadPath } from '../shared/api'
import { SongId, TakeId, TakeSource } from '../shared/domain'
import { isArtist, requireArtist } from './auth'
import { Env } from './env'
import { Store } from './store'

const encodeUploadedTake = Schema.encodeSync(UploadedTake)

const MAX_UPLOAD_BYTES = 95 * 1024 * 1024

const jsonError = (status: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ error: message }, { status })

const UploadQuery = Schema.Struct({
  songId: Schema.optionalKey(SongId),
  title: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(TakeSource),
  durationMs: Schema.optionalKey(Schema.NumberFromString),
  label: Schema.optionalKey(Schema.String),
})

const audioMimeType = (
  contentType: string | undefined,
): Option.Option<string> =>
  Option.filter(
    Option.map(Option.fromUndefinedOr(contentType), value =>
      String.trim(value.split(';')[0] ?? ''),
    ),
    value =>
      value.startsWith('audio/') ||
      value === 'video/webm' ||
      value === 'video/mp4',
  )

const uploadTake = Effect.gen(function* () {
  yield* requireArtist
  const env = yield* Env
  const store = yield* Store
  const request = yield* HttpServerRequest.HttpServerRequest
  const query = yield* HttpServerRequest.schemaSearchParams(UploadQuery)

  const maybeMimeType = audioMimeType(request.headers['content-type'])
  if (Option.isNone(maybeMimeType)) {
    return jsonError(415, 'Send an audio file.')
  }
  const declaredLength = Number(request.headers['content-length'] ?? '0')
  if (declaredLength > MAX_UPLOAD_BYTES) {
    return jsonError(413, 'Audio files are limited to 95 MB.')
  }

  const song = yield* Option.match(Option.fromUndefinedOr(query.songId), {
    onSome: songId =>
      store.findSong(songId).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail('missing-song' as const),
            onSome: Effect.succeed,
          }),
        ),
      ),
    onNone: () => {
      const title = String.trim(query.title ?? '')
      return store.createSong(String.isEmpty(title) ? 'Untitled idea' : title)
    },
  })

  const body = yield* request.arrayBuffer
  if (body.byteLength === 0) {
    return jsonError(400, 'The audio file is empty.')
  }
  if (body.byteLength > MAX_UPLOAD_BYTES) {
    return jsonError(413, 'Audio files are limited to 95 MB.')
  }

  const takeId = TakeId.make(crypto.randomUUID())
  const audioKey = `takes/${song.id}/${takeId}`
  yield* Effect.promise(() =>
    env.AUDIO.put(audioKey, body, {
      httpMetadata: { contentType: maybeMimeType.value },
    }),
  )

  const take = yield* store.addTake({
    takeId,
    songId: song.id,
    source: query.source ?? 'Upload',
    mimeType: maybeMimeType.value,
    sizeBytes: body.byteLength,
    maybeDurationMs: Option.map(
      Option.fromUndefinedOr(query.durationMs),
      Math.round,
    ),
    maybeLabel: Option.filter(
      Option.map(Option.fromUndefinedOr(query.label), String.trim),
      String.isNonEmpty,
    ),
    audioKey,
  })
  const updatedSong = yield* store.findSong(song.id)

  return yield* HttpServerResponse.json(
    encodeUploadedTake({
      song: Option.getOrElse(updatedSong, () => song),
      take,
    }),
    { status: 201 },
  )
}).pipe(
  Effect.catchTags({
    NotSignedIn: () => Effect.succeed(jsonError(401, 'Sign in first.')),
    NotAllowed: () => Effect.succeed(jsonError(403, 'Artists only.')),
    SchemaError: () => Effect.succeed(jsonError(400, 'Bad upload request.')),
  }),
  Effect.catch(error =>
    Effect.succeed(
      error === 'missing-song'
        ? jsonError(404, 'That song no longer exists.')
        : jsonError(500, 'Upload failed.'),
    ),
  ),
)

interface ByteRange {
  readonly offset: number
  readonly length: number
}

const parseRange = (
  header: string | undefined,
  size: number,
): Option.Option<ByteRange> => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String.trim(header ?? ''))
  if (match === null || size === 0) {
    return Option.none()
  }
  const [, startText = '', endText = ''] = match
  if (startText === '' && endText === '') {
    return Option.none()
  }
  if (startText === '') {
    const suffix = Math.min(Number(endText), size)
    return Option.some({ offset: size - suffix, length: suffix })
  }
  const start = Number(startText)
  const end = endText === '' ? size - 1 : Math.min(Number(endText), size - 1)
  if (start > end || start >= size) {
    return Option.none()
  }
  return Option.some({ offset: start, length: end - start + 1 })
}

const streamTake = Effect.gen(function* () {
  const env = yield* Env
  const store = yield* Store
  const request = yield* HttpServerRequest.HttpServerRequest
  const params = yield* HttpRouter.schemaPathParams(
    Schema.Struct({ takeId: TakeId }),
  )

  const maybeStored = yield* store.findTake(params.takeId)
  if (Option.isNone(maybeStored)) {
    return jsonError(404, 'Take not found.')
  }
  const { take, song, audioKey } = maybeStored.value

  const viewerIsArtist = yield* isArtist
  const isPublic =
    song.status === 'Released' &&
    Option.contains(song.maybePrimaryTakeId, take.id)
  if (!viewerIsArtist && !isPublic) {
    return jsonError(404, 'Take not found.')
  }

  const maybeRange = parseRange(request.headers['range'], take.sizeBytes)
  const object = yield* Effect.promise(() =>
    env.AUDIO.get(
      audioKey,
      Option.match(maybeRange, {
        onNone: () => ({}),
        onSome: range => ({
          range: { offset: range.offset, length: range.length },
        }),
      }),
    ),
  )
  if (object === null) {
    return jsonError(404, 'Audio missing.')
  }

  const headers = new Headers({
    'content-type': take.mimeType,
    'accept-ranges': 'bytes',
    'cache-control': viewerIsArtist
      ? 'private, max-age=0'
      : 'public, max-age=300',
    etag: object.httpEtag,
  })

  const response = Option.match(maybeRange, {
    onNone: () => {
      headers.set('content-length', `${object.size}`)
      return new Response(object.body, { status: 200, headers })
    },
    onSome: range => {
      headers.set('content-length', `${range.length}`)
      headers.set(
        'content-range',
        `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`,
      )
      return new Response(object.body, { status: 206, headers })
    },
  })
  return HttpServerResponse.fromWeb(response)
}).pipe(
  Effect.catchTag('SchemaError', () =>
    Effect.succeed(jsonError(404, 'Take not found.')),
  ),
)

export const AudioRoutes = Layer.mergeAll(
  HttpRouter.add('POST', takeUploadPath, uploadTake),
  HttpRouter.add('GET', '/api/takes/:takeId/audio', streamTake),
)
