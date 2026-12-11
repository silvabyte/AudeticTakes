import { Array, Effect, Option, Schema, String } from 'effect'
import { AsyncData, Command, Submodel, type Update } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { pushUrl } from 'foldkit/navigation'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { describeFailure, readAudioDuration, uploadTake, withApi } from '../api'
import { Track } from '../player'
import { captureRouter, libraryRouter } from '../route'
import { SongChanges } from '../shared/api'
import {
  Album,
  AlbumId,
  LyricVersion,
  LyricVersionId,
  ReleaseStatus,
  Song,
  SongDetail,
  SongId,
  Take,
  TakeId,
  formatDuration,
  formatTakeNumber,
  releaseStatuses,
} from '../shared/domain'
import {
  asyncView,
  formatDate,
  formatDateTime,
  releaseStatusLabel,
} from '../ui'
import { takeTrack } from './library'

// MODEL

const SongDetailData = AsyncData.Schema(SongDetail, Schema.String)

export const Tab = Schema.Literals(['Takes', 'Lyrics'])
export type Tab = typeof Tab.Type

export const TitleEditor = defineTaggedUnion({
  Closed: {},
  Editing: { draft: Schema.String },
})

export const AlbumCreator = defineTaggedUnion({
  Closed: {},
  Open: { title: Schema.String },
})

export const Upload = defineTaggedUnion({
  Idle: {},
  Uploading: { fileName: Schema.String },
  Failed: { reason: Schema.String },
})

export const LyricsSave = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Failed: { reason: Schema.String },
})

export const PendingDelete = defineTaggedUnion({
  None: {},
  Take: { takeId: TakeId },
  Song: {},
})

export const Model = Schema.Struct({
  songId: SongId,
  detail: SongDetailData.schema,
  tab: Tab,
  titleEditor: TitleEditor,
  albumCreator: AlbumCreator,
  upload: Upload,
  lyricsDraft: Schema.String,
  lyricsSave: LyricsSave,
  maybeViewedVersionId: Schema.Option(LyricVersionId),
  pendingDelete: PendingDelete,
  maybeError: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  SucceededLoadSong: { detail: SongDetail },
  FailedLoadSong: { reason: Schema.String },
  SelectedTab: { tab: Tab },
  ClickedRename: {},
  ChangedTitleDraft: { value: Schema.String },
  SubmittedTitle: {},
  ClickedCancelRename: {},
  SelectedStatus: { status: ReleaseStatus },
  SelectedAlbum: { value: Schema.String },
  ChangedNewAlbumTitle: { value: Schema.String },
  SubmittedNewAlbum: {},
  ClickedCancelNewAlbum: {},
  ClickedMakePrimary: { takeId: TakeId },
  ClickedPlayTake: { takeId: TakeId },
  ClickedPlayAll: {},
  ChangedTakeLabel: { takeId: TakeId, value: Schema.String },
  ClickedDeleteTake: { takeId: TakeId },
  ClickedDeleteSong: {},
  ClickedConfirmDelete: {},
  ClickedCancelDelete: {},
  SelectedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  ChangedLyrics: { value: Schema.String },
  ClickedSaveLyrics: {},
  SelectedLyricVersion: { versionId: LyricVersionId },
  ClickedBackToDraft: {},
  ClickedRestoreVersion: {},
  ClickedDismissError: {},
  SucceededUpdateSong: { song: Song },
  SucceededCreateAlbum: { album: Album, song: Song },
  SucceededUpdateTake: { take: Take },
  SucceededDeleteTake: { takeId: TakeId },
  SucceededDeleteSong: {},
  SucceededUploadFile: { song: Song, take: Take },
  FailedUploadFile: { reason: Schema.String },
  SucceededSaveLyrics: { version: LyricVersion },
  FailedSaveLyrics: { reason: Schema.String },
  FailedAction: { reason: Schema.String },
  CompletedNavigateToLibrary: {},
})
export type Message = typeof Message.Type

export const OutMessage = defineMessageUnion({
  RequestedPlayback: { queue: Schema.Array(Track), startIndex: Schema.Number },
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const failAction = (error: unknown) =>
  Effect.succeed(Message.FailedAction({ reason: describeFailure(error) }))

const LoadSong = Command.define('LoadSong', {
  args: { songId: SongId },
  messages: [Message.SucceededLoadSong, Message.FailedLoadSong],
  execute: ({ songId }) =>
    withApi(client => client.studio.song({ params: { songId } })).pipe(
      Effect.map(detail => Message.SucceededLoadSong({ detail })),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedLoadSong({ reason: describeFailure(error) }),
        ),
      ),
    ),
})

const UpdateSong = Command.define('UpdateSong', {
  args: { songId: SongId, changes: SongChanges },
  messages: [Message.SucceededUpdateSong, Message.FailedAction],
  execute: ({ songId, changes }) =>
    withApi(client =>
      client.studio.updateSong({ params: { songId }, payload: changes }),
    ).pipe(
      Effect.map(song => Message.SucceededUpdateSong({ song })),
      Effect.catch(failAction),
    ),
})

const CreateAlbumForSong = Command.define('CreateAlbumForSong', {
  args: { songId: SongId, title: Schema.String },
  messages: [Message.SucceededCreateAlbum, Message.FailedAction],
  execute: ({ songId, title }) =>
    withApi(client =>
      Effect.gen(function* () {
        const album = yield* client.studio.createAlbum({ payload: { title } })
        const song = yield* client.studio.updateSong({
          params: { songId },
          payload: { maybeAlbumId: Option.some(album.id) },
        })
        return Message.SucceededCreateAlbum({ album, song })
      }),
    ).pipe(Effect.catch(failAction)),
})

const LabelTake = Command.define('LabelTake', {
  args: { takeId: TakeId, label: Schema.String },
  messages: [Message.SucceededUpdateTake, Message.FailedAction],
  execute: ({ takeId, label }) =>
    withApi(client =>
      client.studio.updateTake({
        params: { takeId },
        payload: { maybeLabel: Option.some(label) },
      }),
    ).pipe(
      Effect.map(take => Message.SucceededUpdateTake({ take })),
      Effect.catch(failAction),
    ),
})

const DeleteTake = Command.define('DeleteTake', {
  args: { takeId: TakeId },
  messages: [Message.SucceededDeleteTake, Message.FailedAction],
  execute: ({ takeId }) =>
    withApi(client => client.studio.deleteTake({ params: { takeId } })).pipe(
      Effect.as(Message.SucceededDeleteTake({ takeId })),
      Effect.catch(failAction),
    ),
})

const DeleteSong = Command.define('DeleteSong', {
  args: { songId: SongId },
  messages: [Message.SucceededDeleteSong, Message.FailedAction],
  execute: ({ songId }) =>
    withApi(client => client.studio.deleteSong({ params: { songId } })).pipe(
      Effect.as(Message.SucceededDeleteSong()),
      Effect.catch(failAction),
    ),
})

const NavigateToLibrary = Command.define('NavigateToLibrary', {
  messages: [Message.CompletedNavigateToLibrary],
  execute: pushUrl(libraryRouter()).pipe(
    Effect.as(Message.CompletedNavigateToLibrary()),
  ),
})

const UploadFile = Command.define('UploadFile', {
  args: { songId: SongId, file: Schema.instanceOf(File) },
  messages: [Message.SucceededUploadFile, Message.FailedUploadFile],
  execute: ({ songId, file }) =>
    readAudioDuration(file).pipe(
      Effect.flatMap(maybeDurationMs =>
        uploadTake({
          audio: file,
          source: 'Upload',
          maybeDurationMs,
          target: { _tag: 'ExistingSong', songId },
        }),
      ),
      Effect.map(({ song, take }) =>
        Message.SucceededUploadFile({ song, take }),
      ),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedUploadFile({ reason: describeFailure(error) }),
        ),
      ),
    ),
})

const SaveLyrics = Command.define('SaveLyrics', {
  args: { songId: SongId, body: Schema.String },
  messages: [Message.SucceededSaveLyrics, Message.FailedSaveLyrics],
  execute: ({ songId, body }) =>
    withApi(client =>
      client.studio.saveLyrics({ params: { songId }, payload: { body } }),
    ).pipe(
      Effect.map(version => Message.SucceededSaveLyrics({ version })),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedSaveLyrics({ reason: describeFailure(error) }),
        ),
      ),
    ),
})

// INIT

export const init = (songId: SongId): Update.Return<Model, Message> => ({
  model: {
    songId,
    detail: SongDetailData.Loading(),
    tab: 'Takes',
    titleEditor: TitleEditor.Closed(),
    albumCreator: AlbumCreator.Closed(),
    upload: Upload.Idle(),
    lyricsDraft: '',
    lyricsSave: LyricsSave.Idle(),
    maybeViewedVersionId: Option.none(),
    pendingDelete: PendingDelete.None(),
    maybeError: Option.none(),
  },
  commands: [LoadSong({ songId })],
})

// UPDATE

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage
>

const latestLyrics = (detail: SongDetail): string =>
  Option.match(Array.head(detail.lyricVersions), {
    onNone: () => '',
    onSome: version => version.body,
  })

const modifyDetail = (
  model: Model,
  modify: (detail: SongDetail) => SongDetail,
): Model =>
  modifyFields(model, {
    detail: detail =>
      Option.match(AsyncData.getData(detail), {
        onNone: () => detail,
        onSome: data => SongDetailData.Success({ data: modify(data) }),
      }),
  })

const withSong = (model: Model, song: Song): Model =>
  modifyDetail(model, detail => ({ ...detail, song }))

const withError = (model: Model, reason: string): Model =>
  modifyFields(model, { maybeError: () => Option.some(reason) })

const songChange = (model: Model, changes: SongChanges): UpdateReturn => ({
  model: modifyFields(model, { maybeError: () => Option.none() }),
  commands: [UpdateSong({ songId: model.songId, changes })],
})

const queueOf = (detail: SongDetail): ReadonlyArray<Track> =>
  Array.map(detail.takes, take => takeTrack(detail.song, take))

const playFrom = (
  model: Model,
  maybeTakeId: Option.Option<TakeId>,
): UpdateReturn =>
  Option.match(AsyncData.getData(model.detail), {
    onNone: () => ({ model }),
    onSome: detail => {
      const queue = queueOf(detail)
      const startIndex = Option.getOrElse(
        Option.flatMap(maybeTakeId, takeId =>
          Array.findFirstIndex(queue, track => track.takeId === takeId),
        ),
        () => 0,
      )
      return Array.isReadonlyArrayEmpty(queue)
        ? { model }
        : {
            model,
            outMessage: OutMessage.RequestedPlayback({ queue, startIndex }),
          }
    },
  })

const viewedVersion = (model: Model): Option.Option<LyricVersion> =>
  Option.flatMap(model.maybeViewedVersionId, versionId =>
    Option.flatMap(AsyncData.getData(model.detail), detail =>
      Array.findFirst(
        detail.lyricVersions,
        version => version.id === versionId,
      ),
    ),
  )

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    SucceededLoadSong: ({ detail }) => ({
      model: modifyFields(model, {
        detail: () => SongDetailData.Success({ data: detail }),
        lyricsDraft: () => latestLyrics(detail),
      }),
    }),

    FailedLoadSong: ({ reason }) => ({
      model: modifyFields(model, {
        detail: () => SongDetailData.Failure({ error: reason }),
      }),
    }),

    SelectedTab: ({ tab }) => ({
      model: modifyFields(model, { tab: () => tab }),
    }),

    ClickedRename: () =>
      Option.match(AsyncData.getData(model.detail), {
        onNone: () => ({ model }),
        onSome: detail => ({
          model: modifyFields(model, {
            titleEditor: () =>
              TitleEditor.Editing({ draft: detail.song.title }),
          }),
        }),
      }),

    ChangedTitleDraft: ({ value }) => ({
      model: modifyFields(model, {
        titleEditor: () => TitleEditor.Editing({ draft: value }),
      }),
    }),

    SubmittedTitle: () => {
      if (model.titleEditor._tag !== 'Editing') {
        return { model }
      }
      const title = String.trim(model.titleEditor.draft)
      const closed = modifyFields(model, {
        titleEditor: () => TitleEditor.Closed(),
      })
      return String.isEmpty(title)
        ? { model: closed }
        : songChange(closed, { title })
    },

    ClickedCancelRename: () => ({
      model: modifyFields(model, { titleEditor: () => TitleEditor.Closed() }),
    }),

    SelectedStatus: ({ status }) => songChange(model, { status }),

    SelectedAlbum: ({ value }) => {
      if (value === 'new') {
        return {
          model: modifyFields(model, {
            albumCreator: () => AlbumCreator.Open({ title: '' }),
          }),
        }
      }
      return songChange(model, {
        maybeAlbumId:
          value === '' ? Option.none() : Option.some(AlbumId.make(value)),
      })
    },

    ChangedNewAlbumTitle: ({ value }) => ({
      model: modifyFields(model, {
        albumCreator: () => AlbumCreator.Open({ title: value }),
      }),
    }),

    SubmittedNewAlbum: () => {
      if (model.albumCreator._tag !== 'Open') {
        return { model }
      }
      const title = String.trim(model.albumCreator.title)
      if (String.isEmpty(title)) {
        return { model }
      }
      return {
        model: modifyFields(model, {
          albumCreator: () => AlbumCreator.Closed(),
        }),
        commands: [CreateAlbumForSong({ songId: model.songId, title })],
      }
    },

    ClickedCancelNewAlbum: () => ({
      model: modifyFields(model, { albumCreator: () => AlbumCreator.Closed() }),
    }),

    ClickedMakePrimary: ({ takeId }) =>
      songChange(model, { primaryTakeId: takeId }),

    ClickedPlayTake: ({ takeId }) => playFrom(model, Option.some(takeId)),

    ClickedPlayAll: () => playFrom(model, Option.none()),

    ChangedTakeLabel: ({ takeId, value }) => ({
      model,
      commands: [LabelTake({ takeId, label: value })],
    }),

    ClickedDeleteTake: ({ takeId }) => ({
      model: modifyFields(model, {
        pendingDelete: () => PendingDelete.Take({ takeId }),
      }),
    }),

    ClickedDeleteSong: () => ({
      model: modifyFields(model, { pendingDelete: () => PendingDelete.Song() }),
    }),

    ClickedConfirmDelete: () => {
      const cleared = modifyFields(model, {
        pendingDelete: () => PendingDelete.None(),
      })
      return PendingDelete.match<UpdateReturn>(model.pendingDelete, {
        None: () => ({ model }),
        Take: ({ takeId }) => ({
          model: cleared,
          commands: [DeleteTake({ takeId })],
        }),
        Song: () => ({
          model: cleared,
          commands: [DeleteSong({ songId: model.songId })],
        }),
      })
    },

    ClickedCancelDelete: () => ({
      model: modifyFields(model, { pendingDelete: () => PendingDelete.None() }),
    }),

    SelectedFiles: ({ files }) =>
      Option.match(Array.head(files), {
        onNone: () => ({ model }),
        onSome: file => ({
          model: modifyFields(model, {
            upload: () => Upload.Uploading({ fileName: file.name }),
          }),
          commands: [UploadFile({ songId: model.songId, file })],
        }),
      }),

    ChangedLyrics: ({ value }) => ({
      model: modifyFields(model, {
        lyricsDraft: () => value,
        lyricsSave: () => LyricsSave.Idle(),
      }),
    }),

    ClickedSaveLyrics: () =>
      model.lyricsSave._tag === 'Saving'
        ? { model }
        : {
            model: modifyFields(model, {
              lyricsSave: () => LyricsSave.Saving(),
            }),
            commands: [
              SaveLyrics({ songId: model.songId, body: model.lyricsDraft }),
            ],
          },

    SelectedLyricVersion: ({ versionId }) => ({
      model: modifyFields(model, {
        maybeViewedVersionId: () => Option.some(versionId),
      }),
    }),

    ClickedBackToDraft: () => ({
      model: modifyFields(model, { maybeViewedVersionId: () => Option.none() }),
    }),

    ClickedRestoreVersion: () =>
      Option.match(viewedVersion(model), {
        onNone: () => ({ model }),
        onSome: version => ({
          model: modifyFields(model, {
            lyricsDraft: () => version.body,
            maybeViewedVersionId: () => Option.none(),
          }),
        }),
      }),

    ClickedDismissError: () => ({
      model: modifyFields(model, { maybeError: () => Option.none() }),
    }),

    SucceededUpdateSong: ({ song }) => ({ model: withSong(model, song) }),

    SucceededCreateAlbum: ({ album, song }) => ({
      model: modifyDetail(model, detail => ({
        ...detail,
        song,
        albums: Array.prepend(detail.albums, album),
      })),
    }),

    SucceededUpdateTake: ({ take }) => ({
      model: modifyDetail(model, detail => ({
        ...detail,
        takes: Array.map(detail.takes, existing =>
          existing.id === take.id ? take : existing,
        ),
      })),
    }),

    SucceededDeleteTake: () => ({
      model,
      commands: [LoadSong({ songId: model.songId })],
    }),

    SucceededDeleteSong: () => ({ model, commands: [NavigateToLibrary()] }),

    SucceededUploadFile: ({ song, take }) => ({
      model: modifyFields(
        modifyDetail(model, detail => ({
          ...detail,
          song,
          takes: Array.append(detail.takes, take),
        })),
        { upload: () => Upload.Idle() },
      ),
    }),

    FailedUploadFile: ({ reason }) => ({
      model: modifyFields(model, { upload: () => Upload.Failed({ reason }) }),
    }),

    SucceededSaveLyrics: ({ version }) => ({
      model: modifyFields(
        modifyDetail(model, detail => ({
          ...detail,
          lyricVersions: Array.prepend(detail.lyricVersions, version),
        })),
        { lyricsSave: () => LyricsSave.Idle() },
      ),
    }),

    FailedSaveLyrics: ({ reason }) => ({
      model: modifyFields(model, {
        lyricsSave: () => LyricsSave.Failed({ reason }),
      }),
    }),

    FailedAction: ({ reason }) => ({ model: withError(model, reason) }),

    CompletedNavigateToLibrary: () => ({ model }),
  })

// VIEW

const statusHelp: Record<ReleaseStatus, string> = {
  Private: 'Only you can hear it.',
  Shadow: 'Listed on your public page, greyed out — a teaser.',
  Released: 'Fans can play the primary take.',
}

const titleView = (model: Model, song: Song, h: HtmlBuilder<Message>): Html =>
  TitleEditor.match(model.titleEditor, {
    Closed: () =>
      h.div(
        [h.Class('flex min-w-0 items-baseline gap-3')],
        [
          h.h1(
            [
              h.Class(
                'truncate text-3xl font-medium tracking-tight sm:text-4xl',
              ),
            ],
            [song.title],
          ),
          h.button(
            [
              h.Type('button'),
              h.Class('label hover:text-signal'),
              h.OnClick(Message.ClickedRename()),
            ],
            ['Rename'],
          ),
        ],
      ),
    Editing: ({ draft }) =>
      h.form(
        [h.Class('flex flex-wrap gap-2'), h.OnSubmit(Message.SubmittedTitle())],
        [
          h.input([
            h.Class('field max-w-md text-xl'),
            h.AriaLabel('Song title'),
            h.Value(draft),
            h.OnInput(value => Message.ChangedTitleDraft({ value })),
          ]),
          h.button([h.Type('submit'), h.Class('key key-signal')], ['Save']),
          h.button(
            [
              h.Type('button'),
              h.Class('key'),
              h.OnClick(Message.ClickedCancelRename()),
            ],
            ['Cancel'],
          ),
        ],
      ),
  })

const releaseView = (song: Song, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-2')],
    [
      h.p([h.Class('label')], ['Release']),
      h.div(
        [
          h.Class('flex gap-1.5'),
          h.Role('radiogroup'),
          h.AriaLabel('Release status'),
        ],
        Array.map(releaseStatuses, status =>
          h.button(
            [
              h.Type('button'),
              h.Role('radio'),
              h.AriaChecked(song.status === status),
              h.Class(
                `key flex-1 ${song.status === status ? (status === 'Released' ? 'key-signal' : 'key-ink') : ''}`,
              ),
              h.OnClick(Message.SelectedStatus({ status })),
            ],
            [releaseStatusLabel(status)],
          ),
        ),
      ),
      h.p([h.Class('text-sm text-ink-soft')], [statusHelp[song.status]]),
    ],
  )

const albumView = (
  model: Model,
  detail: SongDetail,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-2')],
    [
      h.label([h.Class('label'), h.For('song-album')], ['Album']),
      AlbumCreator.match(model.albumCreator, {
        Closed: () =>
          h.select(
            [
              h.Id('song-album'),
              h.Class('field'),
              h.OnChange(value => Message.SelectedAlbum({ value })),
            ],
            [
              h.option(
                [
                  h.Value(''),
                  h.Selected(Option.isNone(detail.song.maybeAlbumId)),
                ],
                ['No album (single)'],
              ),
              ...Array.map(detail.albums, album =>
                h.option(
                  [
                    h.Value(album.id),
                    h.Selected(
                      Option.contains(detail.song.maybeAlbumId, album.id),
                    ),
                  ],
                  [album.title],
                ),
              ),
              h.option([h.Value('new')], ['+ New album…']),
            ],
          ),
        Open: ({ title }) =>
          h.form(
            [h.Class('flex gap-2'), h.OnSubmit(Message.SubmittedNewAlbum())],
            [
              h.input([
                h.Id('song-album'),
                h.Class('field'),
                h.Placeholder('Album title'),
                h.Value(title),
                h.OnInput(value => Message.ChangedNewAlbumTitle({ value })),
              ]),
              h.button(
                [h.Type('submit'), h.Class('key key-signal')],
                ['Create'],
              ),
              h.button(
                [
                  h.Type('button'),
                  h.Class('key'),
                  h.OnClick(Message.ClickedCancelNewAlbum()),
                ],
                ['✕'],
              ),
            ],
          ),
      }),
      Option.match(detail.song.maybeTrackNumber, {
        onNone: () => h.empty,
        onSome: trackNumber =>
          h.p([h.Class('text-sm text-ink-soft')], [`Track ${trackNumber}`]),
      }),
    ],
  )

const confirmView = (prompt: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Role('alertdialog'),
      h.Class(
        'flex flex-wrap items-center gap-3 rounded-lg border border-signal/40 bg-signal/10 px-3 py-2',
      ),
    ],
    [
      h.p([h.Class('flex-1 text-sm')], [prompt]),
      h.button(
        [
          h.Type('button'),
          h.Class('key'),
          h.OnClick(Message.ClickedCancelDelete()),
        ],
        ['Keep'],
      ),
      h.button(
        [
          h.Type('button'),
          h.Class('key key-signal'),
          h.OnClick(Message.ClickedConfirmDelete()),
        ],
        ['Delete'],
      ),
    ],
  )

const takeView = (
  model: Model,
  song: Song,
  take: Take,
  h: HtmlBuilder<Message>,
): Html => {
  const isPrimary = Option.contains(song.maybePrimaryTakeId, take.id)
  const isPendingDelete =
    model.pendingDelete._tag === 'Take' &&
    model.pendingDelete.takeId === take.id
  return h.keyed('li')(
    take.id,
    [h.Class('flex flex-col gap-2 py-3')],
    [
      h.div(
        [h.Class('flex flex-wrap items-center gap-3')],
        [
          h.button(
            [
              h.Type('button'),
              h.Class(
                `key size-11 shrink-0 px-0 ${isPrimary ? 'key-signal' : ''}`,
              ),
              h.AriaLabel(`Play ${formatTakeNumber(take.number)}`),
              h.OnClick(Message.ClickedPlayTake({ takeId: take.id })),
            ],
            ['▶'],
          ),
          h.div(
            [h.Class('flex min-w-0 flex-col')],
            [
              h.span(
                [h.Class('font-mono text-sm tracking-widest')],
                [formatTakeNumber(take.number)],
              ),
              h.span(
                [h.Class('label')],
                [
                  `${formatDateTime(take.createdAt)} · ${take.source === 'Recording' ? 'Recorded' : 'Uploaded'} · ${Option.match(take.maybeDurationMs, { onNone: () => '--:--', onSome: formatDuration })}`,
                ],
              ),
            ],
          ),
          h.input([
            h.Class('field max-w-56 flex-1 py-1.5 text-sm'),
            h.Placeholder('Label (e.g. acoustic, demo)'),
            h.AriaLabel(`Label for ${formatTakeNumber(take.number)}`),
            h.Value(Option.getOrElse(take.maybeLabel, () => '')),
            h.OnChange(value =>
              Message.ChangedTakeLabel({ takeId: take.id, value }),
            ),
          ]),
          h.div(
            [h.Class('ml-auto flex gap-2')],
            [
              isPrimary
                ? h.span([h.Class('chip text-signal')], ['★ Primary'])
                : h.button(
                    [
                      h.Type('button'),
                      h.Class('key px-3'),
                      h.OnClick(
                        Message.ClickedMakePrimary({ takeId: take.id }),
                      ),
                    ],
                    ['☆ Make primary'],
                  ),
              h.button(
                [
                  h.Type('button'),
                  h.Class('key size-11 px-0'),
                  h.AriaLabel(`Delete ${formatTakeNumber(take.number)}`),
                  h.OnClick(Message.ClickedDeleteTake({ takeId: take.id })),
                ],
                ['🗑'],
              ),
            ],
          ),
        ],
      ),
      isPendingDelete
        ? confirmView(
            `Delete ${formatTakeNumber(take.number)}? The audio is removed for good.`,
            h,
          )
        : h.empty,
    ],
  )
}

const uploadView = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center gap-3')],
    [
      h.a(
        [
          h.Href(captureRouter({ maybeSongId: Option.some(model.songId) })),
          h.Class('key key-signal'),
        ],
        ['● Record take'],
      ),
      h.label(
        [h.Class('key cursor-pointer')],
        [
          '⇪ Upload audio',
          h.input([
            h.Type('file'),
            h.Accept('audio/*'),
            h.Class('sr-only'),
            h.OnFileChange(files => Message.SelectedFiles({ files })),
          ]),
        ],
      ),
      Upload.match(model.upload, {
        Idle: () => h.empty,
        Uploading: ({ fileName }) =>
          h.span(
            [h.Class('label'), h.AriaLive('polite')],
            [`Uploading ${fileName}…`],
          ),
        Failed: ({ reason }) =>
          h.span([h.Role('alert'), h.Class('text-sm text-signal')], [reason]),
      }),
    ],
  )

const takesView = (
  model: Model,
  detail: SongDetail,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      uploadView(model, h),
      Array.match(detail.takes, {
        onEmpty: () =>
          h.p(
            [h.Class('label py-8 text-center')],
            ['No takes yet — record one'],
          ),
        onNonEmpty: takes =>
          h.ol(
            [h.Class('divide-y divide-alu-dark')],
            Array.map(takes, take => takeView(model, detail.song, take, h)),
          ),
      }),
    ],
  )

const lyricsEditorView = (
  model: Model,
  detail: SongDetail,
  h: HtmlBuilder<Message>,
): Html => {
  const isDirty = model.lyricsDraft !== latestLyrics(detail)
  return h.div(
    [h.Class('flex flex-col gap-3')],
    [
      h.textarea([
        h.Class('field min-h-80 font-mono text-[15px] leading-7'),
        h.AriaLabel('Lyrics'),
        h.Placeholder('Verse 1…'),
        h.Value(model.lyricsDraft),
        h.OnInput(value => Message.ChangedLyrics({ value })),
      ]),
      h.div(
        [h.Class('flex flex-wrap items-center gap-3')],
        [
          h.button(
            [
              h.Type('button'),
              h.Class('key key-signal'),
              h.Disabled(!isDirty || model.lyricsSave._tag === 'Saving'),
              h.OnClick(Message.ClickedSaveLyrics()),
            ],
            [model.lyricsSave._tag === 'Saving' ? 'Saving…' : 'Save version'],
          ),
          h.span([h.Class('label')], [isDirty ? 'Unsaved changes' : 'Saved']),
          LyricsSave.match(model.lyricsSave, {
            Idle: () => h.empty,
            Saving: () => h.empty,
            Failed: ({ reason }) =>
              h.span(
                [h.Role('alert'), h.Class('text-sm text-signal')],
                [reason],
              ),
          }),
        ],
      ),
    ],
  )
}

const versionView = (version: LyricVersion, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-3')],
    [
      h.div(
        [h.Class('flex flex-wrap items-center gap-3')],
        [
          h.p(
            [h.Class('label')],
            [`Version from ${formatDateTime(version.createdAt)}`],
          ),
          h.button(
            [
              h.Type('button'),
              h.Class('key'),
              h.OnClick(Message.ClickedBackToDraft()),
            ],
            ['← Back to draft'],
          ),
          h.button(
            [
              h.Type('button'),
              h.Class('key key-ink'),
              h.OnClick(Message.ClickedRestoreVersion()),
            ],
            ['Restore into draft'],
          ),
        ],
      ),
      h.pre(
        [h.Class('lcd min-h-80 whitespace-pre-wrap p-4 text-[15px] leading-7')],
        [String.isEmpty(version.body) ? '(empty)' : version.body],
      ),
    ],
  )

const historyView = (
  model: Model,
  detail: SongDetail,
  h: HtmlBuilder<Message>,
): Html =>
  h.aside(
    [h.Class('flex flex-col gap-2')],
    [
      h.p([h.Class('label')], ['History']),
      Array.match(detail.lyricVersions, {
        onEmpty: () =>
          h.p([h.Class('text-sm text-ink-soft')], ['No saved versions yet.']),
        onNonEmpty: versions =>
          h.ol(
            [h.Class('flex max-h-96 flex-col gap-1 overflow-y-auto')],
            Array.map(versions, (version, index) =>
              h.keyed('li')(
                version.id,
                [],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class(
                        `w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-alu ${Option.contains(model.maybeViewedVersionId, version.id) ? 'bg-ink text-lcd-ink hover:bg-ink' : ''}`,
                      ),
                      h.OnClick(
                        Message.SelectedLyricVersion({ versionId: version.id }),
                      ),
                    ],
                    [
                      h.span(
                        [h.Class('font-mono text-xs')],
                        [`v${versions.length - index}`],
                      ),
                      ` · ${formatDateTime(version.createdAt)}`,
                    ],
                  ),
                ],
              ),
            ),
          ),
      }),
    ],
  )

const lyricsView = (
  model: Model,
  detail: SongDetail,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('grid gap-6 md:grid-cols-[1fr_14rem]')],
    [
      Option.match(viewedVersion(model), {
        onNone: () => lyricsEditorView(model, detail, h),
        onSome: version => versionView(version, h),
      }),
      historyView(model, detail, h),
    ],
  )

const tabsView = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex gap-1.5'), h.Role('tablist')],
    Array.map(['Takes', 'Lyrics'] as const, tab =>
      h.button(
        [
          h.Type('button'),
          h.Role('tab'),
          h.AriaSelected(model.tab === tab),
          h.Class(`key ${model.tab === tab ? 'key-ink' : ''}`),
          h.OnClick(Message.SelectedTab({ tab })),
        ],
        [tab],
      ),
    ),
  )

const errorView = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeError, {
    onNone: () => h.empty,
    onSome: reason =>
      h.div(
        [
          h.Role('alert'),
          h.Class(
            'flex items-center justify-between gap-3 rounded-lg border border-signal/40 bg-signal/10 px-3 py-2 text-sm',
          ),
        ],
        [
          h.span([], [reason]),
          h.button(
            [
              h.Type('button'),
              h.Class('label'),
              h.OnClick(Message.ClickedDismissError()),
            ],
            ['OK'],
          ),
        ],
      ),
  })

const detailView = (
  model: Model,
  detail: SongDetail,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-6')],
    [
      h.header(
        [h.Class('flex flex-col gap-1')],
        [
          h.a(
            [h.Href(libraryRouter()), h.Class('label hover:text-signal')],
            ['← Songs'],
          ),
          titleView(model, detail.song, h),
          h.p(
            [h.Class('label')],
            [
              `Started ${formatDate(detail.song.createdAt)} · ${detail.takes.length} ${detail.takes.length === 1 ? 'take' : 'takes'} · ${detail.lyricVersions.length} lyric ${detail.lyricVersions.length === 1 ? 'version' : 'versions'}`,
            ],
          ),
        ],
      ),
      errorView(model, h),
      h.section(
        [h.Class('panel grid gap-5 p-4 sm:grid-cols-2 sm:p-5')],
        [releaseView(detail.song, h), albumView(model, detail, h)],
      ),
      h.section(
        [h.Class('panel flex flex-col gap-4 p-4 sm:p-5')],
        [
          h.div(
            [h.Class('flex flex-wrap items-center justify-between gap-3')],
            [
              tabsView(model, h),
              model.tab === 'Takes' &&
              Array.isReadonlyArrayNonEmpty(detail.takes)
                ? h.button(
                    [
                      h.Type('button'),
                      h.Class('key'),
                      h.OnClick(Message.ClickedPlayAll()),
                    ],
                    ['▶ Play all takes'],
                  )
                : h.empty,
            ],
          ),
          model.tab === 'Takes'
            ? takesView(model, detail, h)
            : lyricsView(model, detail, h),
        ],
      ),
      h.footer(
        [h.Class('flex flex-col gap-3 pb-6')],
        [
          model.pendingDelete._tag === 'Song'
            ? confirmView(
                'Delete this song, every take and all lyric versions?',
                h,
              )
            : h.button(
                [
                  h.Type('button'),
                  h.Class('label self-start hover:text-signal'),
                  h.OnClick(Message.ClickedDeleteSong()),
                ],
                ['Delete song'],
              ),
        ],
      ),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h): Html =>
  asyncView(model.detail, detail => detailView(model, detail, h), h),
)
