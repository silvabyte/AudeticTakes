import { Array, Effect, Option, Order, Schema } from 'effect'
import { AsyncData, Command, Submodel, type Update } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { describeFailure, withApi } from '../api'
import { Track } from '../player'
import { captureRouter, songRouter } from '../route'
import {
  AlbumId,
  Library,
  type Song,
  type SongWithTakes,
  type Take,
  formatDuration,
  formatTakeNumber,
} from '../shared/domain'
import { asyncView, indexLabel, pageHeaderView, releaseChipView } from '../ui'

// DOMAIN

export const primaryTakeOf = (
  song: Song,
  takes: ReadonlyArray<Take>,
): Option.Option<Take> =>
  Option.orElse(
    Option.flatMap(song.maybePrimaryTakeId, primaryTakeId =>
      Array.findFirst(takes, take => take.id === primaryTakeId),
    ),
    () => Array.last(takes),
  )

export const takeTrack = (song: Song, take: Take): Track => ({
  takeId: take.id,
  title: song.title,
  detail: Option.contains(song.maybePrimaryTakeId, take.id)
    ? `${formatTakeNumber(take.number)} · Primary`
    : Option.match(take.maybeLabel, {
        onNone: () => formatTakeNumber(take.number),
        onSome: label => `${formatTakeNumber(take.number)} · ${label}`,
      }),
})

const LibraryData = AsyncData.Schema(Library, Schema.String)

export const Filter = defineTaggedUnion({
  Primary: {},
  AllTakes: {},
  Album: { albumId: AlbumId },
})
export type Filter = typeof Filter.Type

const byTrackNumber = Order.mapInput(Order.Number, (entry: SongWithTakes) =>
  Option.getOrElse(entry.song.maybeTrackNumber, () => 0),
)

const visibleSongs = (
  library: Library,
  filter: Filter,
): ReadonlyArray<SongWithTakes> =>
  Filter.match(filter, {
    Primary: () => library.songs,
    AllTakes: () => library.songs,
    Album: ({ albumId }) =>
      Array.sort(
        Array.filter(library.songs, entry =>
          Option.contains(entry.song.maybeAlbumId, albumId),
        ),
        byTrackNumber,
      ),
  })

const queueFor = (
  songs: ReadonlyArray<SongWithTakes>,
  filter: Filter,
): ReadonlyArray<Track> =>
  filter._tag === 'AllTakes'
    ? Array.flatMap(songs, ({ song, takes }) =>
        Array.map(takes, take => takeTrack(song, take)),
      )
    : Array.getSomes(
        Array.map(songs, ({ song, takes }) =>
          Option.map(primaryTakeOf(song, takes), take => takeTrack(song, take)),
        ),
      )

// MODEL

export const Model = Schema.Struct({
  library: LibraryData.schema,
  filter: Filter,
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  SelectedFilter: { value: Schema.String },
  ClickedPlayAll: {},
  ClickedPlayTake: { takeId: Schema.String },
  SucceededLoadLibrary: { library: Library },
  FailedLoadLibrary: { reason: Schema.String },
})
export type Message = typeof Message.Type

export const OutMessage = defineMessageUnion({
  RequestedPlayback: { queue: Schema.Array(Track), startIndex: Schema.Number },
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const LoadLibrary = Command.define('LoadLibrary', {
  messages: [Message.SucceededLoadLibrary, Message.FailedLoadLibrary],
  execute: withApi(client => client.studio.library()).pipe(
    Effect.map(library => Message.SucceededLoadLibrary({ library })),
    Effect.catch(error =>
      Effect.succeed(
        Message.FailedLoadLibrary({ reason: describeFailure(error) }),
      ),
    ),
  ),
})

// INIT

export const init = (): Update.Return<Model, Message> => ({
  model: { library: LibraryData.Loading(), filter: Filter.Primary() },
  commands: [LoadLibrary()],
})

// UPDATE

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage
>

const parseFilter = (value: string): Filter =>
  value === 'all'
    ? Filter.AllTakes()
    : value.startsWith('album:')
      ? Filter.Album({ albumId: AlbumId.make(value.slice('album:'.length)) })
      : Filter.Primary()

const filterValue = (filter: Filter): string =>
  Filter.match(filter, {
    Primary: () => 'primary',
    AllTakes: () => 'all',
    Album: ({ albumId }) => `album:${albumId}`,
  })

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    SelectedFilter: ({ value }) => ({
      model: modifyFields(model, { filter: () => parseFilter(value) }),
    }),

    ClickedPlayAll: () =>
      Option.match(AsyncData.getData(model.library), {
        onNone: () => ({ model }),
        onSome: library => {
          const queue = queueFor(
            visibleSongs(library, model.filter),
            model.filter,
          )
          return Array.isReadonlyArrayEmpty(queue)
            ? { model }
            : {
                model,
                outMessage: OutMessage.RequestedPlayback({
                  queue,
                  startIndex: 0,
                }),
              }
        },
      }),

    ClickedPlayTake: ({ takeId }) =>
      Option.match(AsyncData.getData(model.library), {
        onNone: () => ({ model }),
        onSome: library => {
          const queue = queueFor(
            visibleSongs(library, model.filter),
            model.filter,
          )
          return Option.match(
            Array.findFirstIndex(queue, track => track.takeId === takeId),
            {
              onNone: () => ({ model }),
              onSome: startIndex => ({
                model,
                outMessage: OutMessage.RequestedPlayback({ queue, startIndex }),
              }),
            },
          )
        },
      }),

    SucceededLoadLibrary: ({ library }) => ({
      model: modifyFields(model, {
        library: () => LibraryData.Success({ data: library }),
      }),
    }),

    FailedLoadLibrary: ({ reason }) => ({
      model: modifyFields(model, {
        library: () => LibraryData.Failure({ error: reason }),
      }),
    }),
  })

// VIEW

const playKey = (
  takeId: string,
  label: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.button(
    [
      h.Type('button'),
      h.Class('key size-10 shrink-0 px-0'),
      h.AriaLabel(label),
      h.OnClick(Message.ClickedPlayTake({ takeId })),
    ],
    ['▶'],
  )

const takeRowView = (song: Song, take: Take, h: HtmlBuilder<Message>): Html =>
  h.keyed('li')(
    take.id,
    [h.Class('flex items-center gap-3 py-1.5 pl-2')],
    [
      playKey(
        take.id,
        `Play ${song.title} ${formatTakeNumber(take.number)}`,
        h,
      ),
      h.span(
        [h.Class('font-mono text-xs tracking-widest')],
        [formatTakeNumber(take.number)],
      ),
      Option.contains(song.maybePrimaryTakeId, take.id)
        ? h.span([h.Class('chip text-signal')], ['★ Primary'])
        : h.empty,
      h.span(
        [h.Class('truncate text-sm text-ink-soft')],
        [Option.getOrElse(take.maybeLabel, () => '')],
      ),
      h.span(
        [h.Class('ml-auto font-mono text-xs text-ink-faint')],
        [
          Option.match(take.maybeDurationMs, {
            onNone: () => '--:--',
            onSome: formatDuration,
          }),
        ],
      ),
    ],
  )

const songRowView = (
  entry: SongWithTakes,
  index: number,
  filter: Filter,
  h: HtmlBuilder<Message>,
): Html => {
  const { song, takes } = entry
  const maybePrimary = primaryTakeOf(song, takes)
  return h.keyed('li')(
    song.id,
    [h.Class('py-3')],
    [
      h.div(
        [h.Class('flex items-center gap-3')],
        [
          Option.match(maybePrimary, {
            onNone: () =>
              h.span([h.Class('key size-10 shrink-0 px-0 opacity-40')], ['–']),
            onSome: take => playKey(take.id, `Play ${song.title}`, h),
          }),
          h.span(
            [h.Class('w-6 shrink-0 font-mono text-xs text-ink-faint')],
            [indexLabel(index)],
          ),
          h.div(
            [
              h.Class(
                'flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3',
              ),
            ],
            [
              h.a(
                [
                  h.Href(songRouter({ songId: song.id })),
                  h.Class(
                    'w-full min-w-0 truncate text-lg hover:text-signal sm:w-auto sm:flex-1',
                  ),
                ],
                [song.title],
              ),
              h.div(
                [h.Class('flex shrink-0 items-center gap-2')],
                [
                  releaseChipView(song.status, h),
                  h.span(
                    [h.Class('label shrink-0')],
                    [
                      `${takes.length} ${takes.length === 1 ? 'take' : 'takes'}`,
                    ],
                  ),
                ],
              ),
            ],
          ),
          h.a(
            [
              h.Href(captureRouter({ maybeSongId: Option.some(song.id) })),
              h.Class('key shrink-0 px-3'),
              h.AriaLabel(`Record a new take of ${song.title}`),
            ],
            [
              h.span([h.AriaHidden(true)], ['+']),
              h.span([h.Class('hidden sm:inline')], ['\u00a0Take']),
            ],
          ),
        ],
      ),
      filter._tag === 'AllTakes' && Array.isReadonlyArrayNonEmpty(takes)
        ? h.ul(
            [h.Class('mt-2 ml-12 border-l border-alu-dark')],
            Array.map(takes, take => takeRowView(song, take, h)),
          )
        : h.empty,
    ],
  )
}

const filterView = (
  model: Model,
  library: Library,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center gap-2')],
    [
      h.label([h.Class('label'), h.For('library-filter')], ['Listen to']),
      h.select(
        [
          h.Id('library-filter'),
          h.Class('field w-auto min-w-48 py-2'),
          h.OnChange(value => Message.SelectedFilter({ value })),
        ],
        [
          h.option(
            [h.Value('primary'), h.Selected(model.filter._tag === 'Primary')],
            ['Primary takes'],
          ),
          h.option(
            [h.Value('all'), h.Selected(model.filter._tag === 'AllTakes')],
            ['Every take'],
          ),
          ...Array.map(library.albums, album =>
            h.option(
              [
                h.Value(`album:${album.id}`),
                h.Selected(filterValue(model.filter) === `album:${album.id}`),
              ],
              [`Album · ${album.title}`],
            ),
          ),
        ],
      ),
      h.button(
        [
          h.Type('button'),
          h.Class('key key-signal ml-auto'),
          h.OnClick(Message.ClickedPlayAll()),
        ],
        ['▶ Play all'],
      ),
    ],
  )

const libraryView = (
  model: Model,
  library: Library,
  h: HtmlBuilder<Message>,
): Html => {
  const songs = visibleSongs(library, model.filter)
  return h.div(
    [h.Class('flex flex-col gap-4')],
    [
      filterView(model, library, h),
      h.section(
        [h.Class('panel px-4 py-1')],
        [
          Array.match(songs, {
            onEmpty: () =>
              h.div(
                [h.Class('flex flex-col items-center gap-3 py-12 text-center')],
                [
                  h.p([h.Class('label')], ['Nothing here yet']),
                  h.a(
                    [
                      h.Href(captureRouter({ maybeSongId: Option.none() })),
                      h.Class('key key-signal'),
                    ],
                    ['● Capture an idea'],
                  ),
                ],
              ),
            onNonEmpty: nonEmptySongs =>
              h.ol(
                [h.Class('divide-y divide-alu-dark')],
                Array.map(nonEmptySongs, (entry, index) =>
                  songRowView(entry, index, model.filter, h),
                ),
              ),
          }),
        ],
      ),
    ],
  )
}

export const view = Submodel.defineView<Model, Message>((model, h): Html =>
  h.div(
    [h.Class('flex flex-col gap-6')],
    [
      pageHeaderView(
        'Library',
        'Songs',
        [
          h.a(
            [
              h.Href(captureRouter({ maybeSongId: Option.none() })),
              h.Class('key key-ink'),
            ],
            ['● New idea'],
          ),
        ],
        h,
      ),
      asyncView(model.library, library => libraryView(model, library, h), h),
    ],
  ),
)
