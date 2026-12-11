import { Effect, Layer, Option, Schema, String } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

import { UploadedTake, takeUploadPath } from '../shared/api'
import { SongId, TakeId, TakeSource } from '../shared/domain'
import { isValidAudioLink } from './audioLinks'
import { isArtist, requireArtist } from './auth'
import { Env } from './env'
import { Store } from './store'
import * as Studio from './studio'

const encodeUploadedTake = Schema.encodeSync(UploadedTake)

const jsonError = (status: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ error: message }, { status })

const UploadQuery = Schema.Struct({
  songId: Schema.optionalKey(SongId),
  title: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(TakeSource),
  durationMs: Schema.optionalKey(Schema.NumberFromString),
  label: Schema.optionalKey(Schema.String),
})

const uploadTake = Effect.gen(function* () {
  yield* requireArtist
  const request = yield* HttpServerRequest.HttpServerRequest
  const query = yield* HttpServerRequest.schemaSearchParams(UploadQuery)
  const contentType = request.headers['content-type']

  // NOTE: Refuse what is certainly wrong before reading the body.
  if (Option.isNone(Studio.audioMimeType(contentType))) {
    return jsonError(415, 'Send an audio file.')
  }
  const declaredLength = Number(request.headers['content-length'] ?? '0')
  if (declaredLength > Studio.MAX_UPLOAD_BYTES) {
    return jsonError(413, Studio.tooLarge.message)
  }

  const uploaded = yield* Studio.addTake({
    maybeSongId: Option.fromUndefinedOr(query.songId),
    maybeTitle: Option.fromUndefinedOr(query.title),
    mimeType: contentType,
    audio: yield* request.arrayBuffer,
    source: query.source ?? 'Upload',
    maybeDurationMs: Option.fromUndefinedOr(query.durationMs),
    maybeLabel: Option.fromUndefinedOr(query.label),
  })
  return yield* HttpServerResponse.json(encodeUploadedTake(uploaded), {
    status: 201,
  })
}).pipe(
  Effect.catchTags({
    NotSignedIn: () => Effect.succeed(jsonError(401, 'Sign in first.')),
    NotAllowed: () => Effect.succeed(jsonError(403, 'Artists only.')),
    NotFound: () =>
      Effect.succeed(jsonError(404, 'That song no longer exists.')),
    UploadRejected: ({ status, message }) =>
      Effect.succeed(jsonError(status, message)),
    SchemaError: () => Effect.succeed(jsonError(400, 'Bad upload request.')),
  }),
  Effect.catch(() => Effect.succeed(jsonError(500, 'Upload failed.'))),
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

const SignedLinkQuery = Schema.Struct({
  expires: Schema.String,
  signature: Schema.String,
})

// Whether the request carries a signed link for this take, and if so whether
// it is valid and unexpired.
const signedLinkStatus = (takeId: TakeId) =>
  Effect.gen(function* () {
    const maybeLink = yield* HttpServerRequest.schemaSearchParams(
      SignedLinkQuery,
    ).pipe(Effect.option)
    if (Option.isNone(maybeLink)) {
      return 'Absent' as const
    }
    const { expires, signature } = maybeLink.value
    return (yield* isValidAudioLink(takeId, expires, signature))
      ? ('Valid' as const)
      : ('Invalid' as const)
  })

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

  const linkStatus = yield* signedLinkStatus(params.takeId)
  const viewerIsArtist = linkStatus === 'Valid' || (yield* isArtist)
  const isPublic =
    song.status === 'Released' &&
    Option.contains(song.maybePrimaryTakeId, take.id)
  if (!viewerIsArtist && !isPublic) {
    return linkStatus === 'Invalid'
      ? jsonError(403, 'This audio link is invalid or has expired.')
      : jsonError(404, 'Take not found.')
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
