import {
  Array,
  Clock,
  Duration,
  Effect,
  Option,
  Order,
  Schema,
  Stream,
  String,
} from 'effect'
import {
  AsyncData,
  Command,
  ManagedResource,
  Submodel,
  type Update,
} from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { describeFailure, uploadTake, withApi } from './api'
import { libraryRouter } from './route'
import { SongId, type SongWithTakes, formatDuration } from './shared/domain'
import * as Stash from './stash'
import { StashedTake } from './stash'
import { asyncView } from './ui'

// DOMAIN

interface MicRecorder {
  readonly stream: MediaStream
  readonly recorder: MediaRecorder
  readonly context: AudioContext
  readonly analyser: AnalyserNode
  readonly samples: Uint8Array<ArrayBuffer>
  readonly chunks: Array<Blob>
}

export const Microphone = ManagedResource.tag<MicRecorder>()('Microphone')
export type MicrophoneService = ManagedResource.ServiceOf<typeof Microphone>

export const SongChoice = Schema.Struct({
  songId: SongId,
  title: Schema.String,
  takeCount: Schema.Number,
})
export type SongChoice = typeof SongChoice.Type

export const SongChoicesData = AsyncData.Schema(
  Schema.Array(SongChoice),
  Schema.String,
)

export const SaveTarget = defineTaggedUnion({
  NewSong: { title: Schema.String },
  ExistingSong: { songId: SongId, title: Schema.String },
})
export type SaveTarget = typeof SaveTarget.Type

export const SaveStep = defineTaggedUnion({
  Choosing: {},
  NamingSong: { title: Schema.String },
  PickingSong: { query: Schema.String },
  Confirming: { songId: SongId, title: Schema.String },
  Saving: { target: SaveTarget },
  Failed: { target: SaveTarget, reason: Schema.String },
})
export type SaveStep = typeof SaveStep.Type

export const Deck = defineTaggedUnion({
  Ready: {},
  Arming: {},
  Recording: { accumulatedMs: Schema.Number, segmentStartedAt: Schema.Number },
  Paused: { accumulatedMs: Schema.Number },
  Stopping: { accumulatedMs: Schema.Number },
  Captured: { take: StashedTake, step: SaveStep },
  MicBlocked: { reason: Schema.String },
})
export type Deck = typeof Deck.Type

// MODEL

export const Model = Schema.Struct({
  deck: Deck,
  clockMs: Schema.Number,
  level: Schema.Number,
  maybePresetSongId: Schema.Option(SongId),
  songs: SongChoicesData.schema,
  stashed: Schema.Array(StashedTake),
  maybeNotice: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  ClickedRecord: {},
  ClickedPause: {},
  ClickedStop: {},
  ClickedDiscard: {},
  ClickedNewSong: {},
  ChangedNewSongTitle: { value: Schema.String },
  SubmittedNewSong: {},
  ClickedAddToSong: {},
  ChangedSongQuery: { value: Schema.String },
  SelectedSong: { songId: SongId, title: Schema.String },
  ClickedConfirmAttach: {},
  ClickedBack: {},
  ClickedRetrySave: {},
  ClickedRecoverStashed: { id: Schema.String },
  ClickedDismissNotice: {},
  FailedAcquireMicrophone: { reason: Schema.String },
  CompletedStartRecording: { atMs: Schema.Number },
  CompletedPauseRecording: { atMs: Schema.Number },
  CompletedResumeRecording: { atMs: Schema.Number },
  CompletedStopRecording: { take: StashedTake },
  FailedStopRecording: { reason: Schema.String },
  Ticked: { nowMs: Schema.Number, level: Schema.Number },
  CompletedStashTake: {},
  FailedStashTake: { reason: Schema.String },
  SucceededLoadStash: { takes: Schema.Array(StashedTake) },
  FailedLoadStash: {},
  CompletedDropStashedTake: {},
  SucceededLoadSongs: { songs: Schema.Array(SongChoice) },
  FailedLoadSongs: { reason: Schema.String },
  SucceededUploadTake: { songId: SongId, stashId: Schema.String },
  FailedUploadTake: { reason: Schema.String },
})
export type Message = typeof Message.Type

export const OutMessage = defineMessageUnion({
  SavedTake: { songId: SongId },
})
export type OutMessage = typeof OutMessage.Type

// INIT

export const initModel = (): Model => ({
  deck: Deck.Ready(),
  clockMs: 0,
  level: 0,
  maybePresetSongId: Option.none(),
  songs: SongChoicesData.Idle(),
  stashed: [],
  maybeNotice: Option.none(),
})

// COMMAND

const preferredMimeType = (): string =>
  Option.getOrElse(
    Array.findFirst(
      ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'],
      type => MediaRecorder.isTypeSupported(type),
    ),
    () => '',
  )

const acquireMicrophone = () =>
  Effect.tryPromise({
    try: async (): Promise<MicRecorder> => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      })
      const mimeType = preferredMimeType()
      const recorder = new MediaRecorder(stream, {
        ...(mimeType === '' ? {} : { mimeType }),
        audioBitsPerSecond: 160_000,
      })
      const context = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      context.createMediaStreamSource(stream).connect(analyser)
      const chunks: Array<Blob> = []
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size > 0) {
          chunks.push(event.data)
        }
      })
      return {
        stream,
        recorder,
        context,
        analyser,
        samples: new Uint8Array(analyser.fftSize),
        chunks,
      }
    },
    catch: error =>
      error instanceof Error && error.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow it in your browser settings.'
        : 'No microphone is available.',
  })

const releaseMicrophone = (mic: MicRecorder) =>
  Effect.sync(() => {
    if (mic.recorder.state !== 'inactive') {
      mic.recorder.stop()
    }
    mic.stream.getTracks().forEach(track => track.stop())
    void mic.context.close()
  })

const RECORDER_TIMESLICE_MS = 1000

export const StartRecording = Command.define('StartRecording', {
  messages: [Message.CompletedStartRecording, Message.FailedAcquireMicrophone],
  execute: Microphone.get.pipe(
    Effect.flatMap(mic =>
      Effect.sync(() => {
        mic.chunks.length = 0
        mic.recorder.start(RECORDER_TIMESLICE_MS)
      }),
    ),
    Effect.andThen(Clock.currentTimeMillis),
    Effect.map(atMs => Message.CompletedStartRecording({ atMs })),
    Effect.catch(() =>
      Effect.succeed(
        Message.FailedAcquireMicrophone({
          reason: 'Recording could not start.',
        }),
      ),
    ),
  ),
})

export const PauseRecording = Command.define('PauseRecording', {
  messages: [Message.CompletedPauseRecording],
  execute: Microphone.get.pipe(
    Effect.flatMap(mic => Effect.sync(() => mic.recorder.pause())),
    Effect.ignore,
    Effect.andThen(Clock.currentTimeMillis),
    Effect.map(atMs => Message.CompletedPauseRecording({ atMs })),
  ),
})

export const ResumeRecording = Command.define('ResumeRecording', {
  messages: [Message.CompletedResumeRecording],
  execute: Microphone.get.pipe(
    Effect.flatMap(mic => Effect.sync(() => mic.recorder.resume())),
    Effect.ignore,
    Effect.andThen(Clock.currentTimeMillis),
    Effect.map(atMs => Message.CompletedResumeRecording({ atMs })),
  ),
})

export const StopRecording = Command.define('StopRecording', {
  args: { durationMs: Schema.Number },
  messages: [Message.CompletedStopRecording, Message.FailedStopRecording],
  execute: ({ durationMs }) =>
    Microphone.get.pipe(
      Effect.flatMap(mic =>
        Effect.callback<Blob>(resume => {
          const handleStop = () => {
            resume(
              Effect.succeed(
                new Blob(mic.chunks, {
                  type: mic.recorder.mimeType || 'audio/webm',
                }),
              ),
            )
          }
          mic.recorder.addEventListener('stop', handleStop, { once: true })
          mic.recorder.stop()
          return Effect.sync(() =>
            mic.recorder.removeEventListener('stop', handleStop),
          )
        }),
      ),
      Effect.flatMap(audio =>
        Effect.all({
          id: Effect.sync(() => crypto.randomUUID()),
          capturedAt: Clock.currentTimeMillis,
        }).pipe(
          Effect.map(({ id, capturedAt }) =>
            Message.CompletedStopRecording({
              take: { id, audio, durationMs, capturedAt },
            }),
          ),
        ),
      ),
      Effect.timeout(Duration.seconds(10)),
      Effect.catch(() =>
        Effect.succeed(
          Message.FailedStopRecording({
            reason: 'The recording could not be saved.',
          }),
        ),
      ),
    ),
})

export const StashTake = Command.define('StashTake', {
  args: { take: StashedTake },
  messages: [Message.CompletedStashTake, Message.FailedStashTake],
  execute: ({ take }) =>
    Stash.putTake(take).pipe(
      Effect.as(Message.CompletedStashTake()),
      Effect.catch(() =>
        Effect.succeed(
          Message.FailedStashTake({
            reason:
              'This device could not keep a backup of the take. Save it now.',
          }),
        ),
      ),
    ),
})

export const DropStashedTake = Command.define('DropStashedTake', {
  args: { id: Schema.String },
  messages: [Message.CompletedDropStashedTake],
  execute: ({ id }) =>
    Stash.deleteTake(id).pipe(
      Effect.ignore,
      Effect.as(Message.CompletedDropStashedTake()),
    ),
})

export const LoadStash = Command.define('LoadStash', {
  messages: [Message.SucceededLoadStash, Message.FailedLoadStash],
  execute: Stash.listTakes.pipe(
    Effect.map(takes => Message.SucceededLoadStash({ takes })),
    Effect.orElseSucceed(() => Message.FailedLoadStash()),
  ),
})

const toSongChoice = ({ song, takes }: SongWithTakes): SongChoice => ({
  songId: song.id,
  title: song.title,
  takeCount: takes.length,
})

export const LoadSongs = Command.define('LoadSongs', {
  messages: [Message.SucceededLoadSongs, Message.FailedLoadSongs],
  execute: withApi(client => client.studio.library()).pipe(
    Effect.map(library =>
      Message.SucceededLoadSongs({
        songs: Array.map(library.songs, toSongChoice),
      }),
    ),
    Effect.catch(error =>
      Effect.succeed(
        Message.FailedLoadSongs({ reason: describeFailure(error) }),
      ),
    ),
  ),
})

export const UploadCapturedTake = Command.define('UploadCapturedTake', {
  args: { take: StashedTake, target: SaveTarget },
  messages: [Message.SucceededUploadTake, Message.FailedUploadTake],
  execute: ({ take, target }) =>
    uploadTake({
      audio: take.audio,
      source: 'Recording',
      maybeDurationMs: Option.some(take.durationMs),
      target: SaveTarget.match(target, {
        NewSong: ({ title }) => ({ _tag: 'NewSong' as const, title }),
        ExistingSong: ({ songId }) => ({
          _tag: 'ExistingSong' as const,
          songId,
        }),
      }),
    }).pipe(
      Effect.map(uploaded =>
        Message.SucceededUploadTake({
          songId: uploaded.song.id,
          stashId: take.id,
        }),
      ),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedUploadTake({ reason: describeFailure(error) }),
        ),
      ),
    ),
})

// UPDATE

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  MicrophoneService
>

const withDeck = (model: Model, deck: Deck): Model =>
  modifyFields(model, { deck: () => deck })

const withStep = (model: Model, step: SaveStep): Model =>
  Deck.match(model.deck, {
    Captured: ({ take }) => withDeck(model, Deck.Captured({ take, step })),
    Ready: () => model,
    Arming: () => model,
    Recording: () => model,
    Paused: () => model,
    Stopping: () => model,
    MicBlocked: () => model,
  })

const elapsedMs = (model: Model): number =>
  Deck.match(model.deck, {
    Recording: ({ accumulatedMs, segmentStartedAt }) =>
      accumulatedMs + Math.max(0, model.clockMs - segmentStartedAt),
    Paused: ({ accumulatedMs }) => accumulatedMs,
    Stopping: ({ accumulatedMs }) => accumulatedMs,
    Captured: ({ take }) => take.durationMs,
    Ready: () => 0,
    Arming: () => 0,
    MicBlocked: () => 0,
  })

const findSongTitle = (model: Model, songId: SongId): Option.Option<string> =>
  Option.flatMap(AsyncData.getData(model.songs), songs =>
    Option.map(
      Array.findFirst(songs, song => song.songId === songId),
      song => song.title,
    ),
  )

const stepAfterCapture = (model: Model): SaveStep =>
  Option.match(model.maybePresetSongId, {
    onNone: () => SaveStep.Choosing(),
    onSome: songId =>
      Option.match(findSongTitle(model, songId), {
        onNone: () => SaveStep.Choosing(),
        onSome: title => SaveStep.Confirming({ songId, title }),
      }),
  })

const ensureSongsLoaded = (model: Model) =>
  AsyncData.isSuccess(model.songs) || AsyncData.isPending(model.songs)
    ? { model, commands: [] as const }
    : {
        model: modifyFields(model, { songs: () => SongChoicesData.Loading() }),
        commands: [LoadSongs()] as const,
      }

export const informRouteEntered = (
  model: Model,
  maybeSongId: Option.Option<SongId>,
): UpdateReturn => ({
  model: modifyFields(model, {
    maybePresetSongId: () => maybeSongId,
    songs: () =>
      AsyncData.isSuccess(model.songs)
        ? model.songs
        : SongChoicesData.Loading(),
  }),
  commands: [LoadSongs(), LoadStash()],
})

const startSave = (
  model: Model,
  take: StashedTake,
  target: SaveTarget,
): UpdateReturn => ({
  model: withDeck(
    model,
    Deck.Captured({ take, step: SaveStep.Saving({ target }) }),
  ),
  commands: [UploadCapturedTake({ take, target })],
})

const defaultIdeaTitle = (capturedAt: number): string =>
  `Idea ${new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(capturedAt)}`

// NOTE: The root owns the microphone's lifecycle callbacks and informs the
// deck through these, rather than constructing deck Messages itself.
export const informMicrophoneAcquired = (model: Model): UpdateReturn =>
  model.deck._tag === 'Arming'
    ? { model, commands: [StartRecording()] }
    : { model }

export const informMicrophoneReleased = (model: Model): UpdateReturn => ({
  model: modifyFields(model, { level: () => 0 }),
})

export const informMicrophoneFailed = (
  model: Model,
  reason: string,
): UpdateReturn => update(model, Message.FailedAcquireMicrophone({ reason }))

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedRecord: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Ready: () => ({
          model: modifyFields(withDeck(model, Deck.Arming()), {
            level: () => 0,
            maybeNotice: () => Option.none(),
          }),
        }),
        MicBlocked: () => ({ model: withDeck(model, Deck.Arming()) }),
        Paused: () => ({ model, commands: [ResumeRecording()] }),
        Recording: () => ({ model, commands: [PauseRecording()] }),
        Arming: () => ({ model }),
        Stopping: () => ({ model }),
        Captured: () => ({ model }),
      }),

    ClickedPause: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Recording: () => ({ model, commands: [PauseRecording()] }),
        Paused: () => ({ model, commands: [ResumeRecording()] }),
        Ready: () => ({ model }),
        Arming: () => ({ model }),
        Stopping: () => ({ model }),
        Captured: () => ({ model }),
        MicBlocked: () => ({ model }),
      }),

    ClickedStop: () => {
      if (model.deck._tag !== 'Recording' && model.deck._tag !== 'Paused') {
        return { model }
      }
      const accumulatedMs = elapsedMs(model)
      return {
        model: withDeck(model, Deck.Stopping({ accumulatedMs })),
        commands: [StopRecording({ durationMs: accumulatedMs })],
      }
    },

    ClickedDiscard: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Captured: ({ take }) => ({
          model: modifyFields(withDeck(model, Deck.Ready()), {
            stashed: () =>
              Array.filter(model.stashed, stashed => stashed.id !== take.id),
          }),
          commands: [DropStashedTake({ id: take.id })],
        }),
        Ready: () => ({ model }),
        Arming: () => ({ model: withDeck(model, Deck.Ready()) }),
        Recording: () => ({ model }),
        Paused: () => ({ model }),
        Stopping: () => ({ model }),
        MicBlocked: () => ({ model: withDeck(model, Deck.Ready()) }),
      }),

    ClickedNewSong: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Captured: ({ take }) => ({
          model: withStep(
            model,
            SaveStep.NamingSong({ title: defaultIdeaTitle(take.capturedAt) }),
          ),
        }),
        Ready: () => ({ model }),
        Arming: () => ({ model }),
        Recording: () => ({ model }),
        Paused: () => ({ model }),
        Stopping: () => ({ model }),
        MicBlocked: () => ({ model }),
      }),

    ChangedNewSongTitle: ({ value }) => ({
      model: withStep(model, SaveStep.NamingSong({ title: value })),
    }),

    SubmittedNewSong: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Captured: ({ take, step }) =>
          step._tag === 'NamingSong'
            ? startSave(
                model,
                take,
                SaveTarget.NewSong({
                  title: String.isEmpty(String.trim(step.title))
                    ? defaultIdeaTitle(take.capturedAt)
                    : String.trim(step.title),
                }),
              )
            : { model },
        Ready: () => ({ model }),
        Arming: () => ({ model }),
        Recording: () => ({ model }),
        Paused: () => ({ model }),
        Stopping: () => ({ model }),
        MicBlocked: () => ({ model }),
      }),

    ClickedAddToSong: () => {
      const songsLoad = ensureSongsLoaded(model)
      return {
        model: withStep(songsLoad.model, SaveStep.PickingSong({ query: '' })),
        commands: songsLoad.commands,
      }
    },

    ChangedSongQuery: ({ value }) => ({
      model: withStep(model, SaveStep.PickingSong({ query: value })),
    }),

    SelectedSong: ({ songId, title }) => ({
      model: withStep(model, SaveStep.Confirming({ songId, title })),
    }),

    ClickedConfirmAttach: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Captured: ({ take, step }) =>
          step._tag === 'Confirming'
            ? startSave(
                model,
                take,
                SaveTarget.ExistingSong({
                  songId: step.songId,
                  title: step.title,
                }),
              )
            : { model },
        Ready: () => ({ model }),
        Arming: () => ({ model }),
        Recording: () => ({ model }),
        Paused: () => ({ model }),
        Stopping: () => ({ model }),
        MicBlocked: () => ({ model }),
      }),

    ClickedBack: () => ({
      model: withStep(model, SaveStep.Choosing()),
    }),

    ClickedRetrySave: () =>
      Deck.match<UpdateReturn>(model.deck, {
        Captured: ({ take, step }) =>
          step._tag === 'Failed'
            ? startSave(model, take, step.target)
            : { model },
        Ready: () => ({ model }),
        Arming: () => ({ model }),
        Recording: () => ({ model }),
        Paused: () => ({ model }),
        Stopping: () => ({ model }),
        MicBlocked: () => ({ model }),
      }),

    ClickedRecoverStashed: ({ id }) =>
      model.deck._tag !== 'Ready' && model.deck._tag !== 'MicBlocked'
        ? { model }
        : Option.match(
            Array.findFirst(model.stashed, take => take.id === id),
            {
              onNone: () => ({ model }),
              onSome: take => {
                const songsLoad = ensureSongsLoaded(model)
                return {
                  model: withDeck(
                    songsLoad.model,
                    Deck.Captured({ take, step: SaveStep.Choosing() }),
                  ),
                  commands: songsLoad.commands,
                }
              },
            },
          ),

    ClickedDismissNotice: () => ({
      model: modifyFields(model, { maybeNotice: () => Option.none() }),
    }),

    FailedAcquireMicrophone: ({ reason }) => ({
      model: withDeck(model, Deck.MicBlocked({ reason })),
    }),

    CompletedStartRecording: ({ atMs }) => ({
      model: modifyFields(
        withDeck(
          model,
          Deck.Recording({ accumulatedMs: 0, segmentStartedAt: atMs }),
        ),
        { clockMs: () => atMs },
      ),
    }),

    CompletedPauseRecording: ({ atMs }) =>
      model.deck._tag === 'Recording'
        ? {
            model: modifyFields(
              withDeck(
                model,
                Deck.Paused({
                  accumulatedMs:
                    model.deck.accumulatedMs +
                    Math.max(0, atMs - model.deck.segmentStartedAt),
                }),
              ),
              { level: () => 0 },
            ),
          }
        : { model },

    CompletedResumeRecording: ({ atMs }) =>
      model.deck._tag === 'Paused'
        ? {
            model: modifyFields(
              withDeck(
                model,
                Deck.Recording({
                  accumulatedMs: model.deck.accumulatedMs,
                  segmentStartedAt: atMs,
                }),
              ),
              { clockMs: () => atMs },
            ),
          }
        : { model },

    CompletedStopRecording: ({ take }) => ({
      model: modifyFields(
        withDeck(model, Deck.Captured({ take, step: stepAfterCapture(model) })),
        {
          level: () => 0,
          stashed: () => Array.append(model.stashed, take),
        },
      ),
      commands: [StashTake({ take })],
    }),

    FailedStopRecording: ({ reason }) => ({
      model: modifyFields(withDeck(model, Deck.Ready()), {
        maybeNotice: () => Option.some(reason),
      }),
    }),

    Ticked: ({ nowMs, level }) => ({
      model: modifyFields(model, {
        clockMs: () => nowMs,
        level: () => level,
      }),
    }),

    CompletedStashTake: () => ({ model }),

    FailedStashTake: ({ reason }) => ({
      model: modifyFields(model, { maybeNotice: () => Option.some(reason) }),
    }),

    SucceededLoadStash: ({ takes }) => ({
      model: modifyFields(model, {
        stashed: () =>
          Deck.match(model.deck, {
            Captured: ({ take }) =>
              Array.some(takes, stashed => stashed.id === take.id)
                ? takes
                : Array.append(takes, take),
            Ready: () => takes,
            Arming: () => takes,
            Recording: () => takes,
            Paused: () => takes,
            Stopping: () => takes,
            MicBlocked: () => takes,
          }),
      }),
    }),

    FailedLoadStash: () => ({ model }),

    CompletedDropStashedTake: () => ({ model }),

    SucceededLoadSongs: ({ songs }) => {
      const nextModel = modifyFields(model, {
        songs: () => SongChoicesData.Success({ data: songs }),
      })
      return Deck.match<UpdateReturn>(nextModel.deck, {
        Captured: ({ step }) =>
          step._tag === 'Choosing'
            ? { model: withStep(nextModel, stepAfterCapture(nextModel)) }
            : { model: nextModel },
        Ready: () => ({ model: nextModel }),
        Arming: () => ({ model: nextModel }),
        Recording: () => ({ model: nextModel }),
        Paused: () => ({ model: nextModel }),
        Stopping: () => ({ model: nextModel }),
        MicBlocked: () => ({ model: nextModel }),
      })
    },

    FailedLoadSongs: ({ reason }) => ({
      model: modifyFields(model, {
        songs: () => SongChoicesData.Failure({ error: reason }),
      }),
    }),

    SucceededUploadTake: ({ songId, stashId }) => ({
      model: modifyFields(withDeck(model, Deck.Ready()), {
        stashed: () => Array.filter(model.stashed, take => take.id !== stashId),
        songs: () => SongChoicesData.Idle(),
        maybePresetSongId: () => Option.none(),
      }),
      commands: [DropStashedTake({ id: stashId })],
      outMessage: OutMessage.SavedTake({ songId }),
    }),

    FailedUploadTake: ({ reason }) =>
      Deck.match<UpdateReturn>(model.deck, {
        Captured: ({ take, step }) =>
          step._tag === 'Saving'
            ? {
                model: withDeck(
                  model,
                  Deck.Captured({
                    take,
                    step: SaveStep.Failed({ target: step.target, reason }),
                  }),
                ),
              }
            : { model },
        Ready: () => ({ model }),
        Arming: () => ({ model }),
        Recording: () => ({ model }),
        Paused: () => ({ model }),
        Stopping: () => ({ model }),
        MicBlocked: () => ({ model }),
      }),
  })

// MANAGED RESOURCE

export const needsMicrophone = (model: Model): boolean =>
  model.deck._tag === 'Arming' ||
  model.deck._tag === 'Recording' ||
  model.deck._tag === 'Paused' ||
  model.deck._tag === 'Stopping'

export const microphoneResource = {
  resource: Microphone,
  acquire: acquireMicrophone,
  release: releaseMicrophone,
}

// SUBSCRIPTION

const TICK_INTERVAL = Duration.millis(80)

const readLevel = (mic: MicRecorder): number => {
  mic.analyser.getByteTimeDomainData(mic.samples)
  const peak = mic.samples.reduce(
    (loudest, sample) => Math.max(loudest, Math.abs(sample - 128)),
    0,
  )
  return Math.min(1, peak / 128)
}

export const streamTicks = Stream.tick(TICK_INTERVAL).pipe(
  Stream.mapEffect(() =>
    Effect.all({
      nowMs: Clock.currentTimeMillis,
      level: Microphone.get.pipe(
        Effect.map(readLevel),
        Effect.orElseSucceed(() => 0),
      ),
    }),
  ),
  Stream.map(Message.Ticked),
)

// VIEW

const LEVEL_BARS = 24

const levelMeterView = (
  level: number,
  isLive: boolean,
  h: HtmlBuilder<Message>,
): Html => {
  const litBars = Math.round(Math.sqrt(level) * LEVEL_BARS)
  return h.div(
    [h.Class('flex h-6 items-end gap-[3px]'), h.AriaHidden(true)],
    Array.makeBy(LEVEL_BARS, index => {
      const isLit = isLive && index < litBars
      const tone =
        index >= LEVEL_BARS - 3
          ? 'bg-signal'
          : index >= LEVEL_BARS - 8
            ? 'bg-lcd-ink'
            : 'bg-go'
      return h.span([
        h.Class(`w-full rounded-[1px] ${isLit ? tone : 'bg-lcd-dim/30'}`),
        h.Style({ height: `${30 + (index / LEVEL_BARS) * 70}%` }),
      ])
    }),
  )
}

const statusWord = (deck: Deck): string =>
  Deck.match(deck, {
    Ready: () => 'READY',
    Arming: () => 'ARMING',
    Recording: () => '● REC',
    Paused: () => 'PAUSE',
    Stopping: () => 'SAVING',
    Captured: () => 'CAPTURED',
    MicBlocked: () => 'NO MIC',
  })

const targetLine = (model: Model): string =>
  Option.match(model.maybePresetSongId, {
    onNone: () => '→ NEW IDEA',
    onSome: songId =>
      `→ ${Option.getOrElse(findSongTitle(model, songId), () => 'SONG').toUpperCase()}`,
  })

const screenView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isLive = model.deck._tag === 'Recording'
  return h.div(
    [h.Class('lcd flex flex-col gap-3 p-4')],
    [
      h.div(
        [
          h.Class(
            'flex items-center justify-between text-[11px] tracking-[0.2em]',
          ),
        ],
        [
          h.span(
            [h.Class(isLive ? 'text-signal' : 'text-lcd-dim')],
            [statusWord(model.deck)],
          ),
          h.span([h.Class('truncate pl-4 text-lcd-dim')], [targetLine(model)]),
        ],
      ),
      h.p(
        [
          h.Class(
            'text-6xl font-light tabular-nums tracking-tight text-lcd-ink sm:text-7xl',
          ),
          h.AriaLive('polite'),
        ],
        [formatDuration(elapsedMs(model))],
      ),
      levelMeterView(model.level, isLive, h),
    ],
  )
}

const controlsView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isRolling =
    model.deck._tag === 'Recording' || model.deck._tag === 'Paused'
  const recordLabel = Deck.match(model.deck, {
    Ready: () => 'Record',
    Arming: () => 'Arming microphone',
    Recording: () => 'Pause recording',
    Paused: () => 'Resume recording',
    Stopping: () => 'Saving',
    Captured: () => 'Record',
    MicBlocked: () => 'Try microphone again',
  })
  return h.div(
    [h.Class('grid grid-cols-[1fr_auto_1fr] items-center gap-6 px-2 py-8')],
    [
      h.button(
        [
          h.Type('button'),
          h.Class('key size-14 justify-self-start px-0 sm:size-auto sm:px-4'),
          h.AriaLabel(model.deck._tag === 'Paused' ? 'Resume' : 'Pause'),
          h.Disabled(!isRolling),
          h.OnClick(Message.ClickedPause()),
        ],
        [
          h.span(
            [h.AriaHidden(true)],
            [model.deck._tag === 'Paused' ? '▶' : '❚❚'],
          ),
          h.span(
            [h.Class('hidden sm:inline'), h.AriaHidden(true)],
            [model.deck._tag === 'Paused' ? '\u00a0Resume' : '\u00a0Pause'],
          ),
        ],
      ),
      h.button([
        h.Type('button'),
        h.Class('rec-button justify-self-center'),
        h.AriaLabel(recordLabel),
        h.DataAttribute(
          'live',
          model.deck._tag === 'Recording' ? 'true' : 'false',
        ),
        h.Disabled(
          model.deck._tag === 'Arming' || model.deck._tag === 'Stopping',
        ),
        h.OnClick(Message.ClickedRecord()),
      ]),
      h.button(
        [
          h.Type('button'),
          h.Class(
            'key key-ink size-14 justify-self-end px-0 sm:size-auto sm:px-4',
          ),
          h.AriaLabel('Stop'),
          h.Disabled(!isRolling),
          h.OnClick(Message.ClickedStop()),
        ],
        [
          h.span([h.AriaHidden(true)], ['■']),
          h.span(
            [h.Class('hidden sm:inline'), h.AriaHidden(true)],
            ['\u00a0Stop'],
          ),
        ],
      ),
    ],
  )
}

const songPickerView = (
  model: Model,
  query: string,
  h: HtmlBuilder<Message>,
): Html => {
  const lowerQuery = query.toLowerCase()
  const listView = (songs: ReadonlyArray<SongChoice>) => {
    const matches = Array.filter(songs, song =>
      song.title.toLowerCase().includes(lowerQuery),
    )
    return Array.match(matches, {
      onEmpty: () =>
        h.p([h.Class('label py-6 text-center')], ['No songs match']),
      onNonEmpty: songsFound =>
        h.ul(
          [h.Class('max-h-72 divide-y divide-alu-dark overflow-y-auto')],
          Array.map(songsFound, song =>
            h.keyed('li')(
              song.songId,
              [],
              [
                h.button(
                  [
                    h.Type('button'),
                    h.Class(
                      'flex w-full items-center justify-between gap-3 px-1 py-3 text-left hover:text-signal',
                    ),
                    h.OnClick(
                      Message.SelectedSong({
                        songId: song.songId,
                        title: song.title,
                      }),
                    ),
                  ],
                  [
                    h.span([h.Class('truncate font-medium')], [song.title]),
                    h.span(
                      [h.Class('label shrink-0')],
                      [`${song.takeCount} takes`],
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
    })
  }
  return h.div(
    [h.Class('flex flex-col gap-3')],
    [
      h.input([
        h.Type('search'),
        h.Class('field'),
        h.Placeholder('Find a song'),
        h.AriaLabel('Find a song'),
        h.Value(query),
        h.OnInput(value => Message.ChangedSongQuery({ value })),
      ]),
      asyncView(model.songs, listView, h),
      h.button(
        [
          h.Type('button'),
          h.Class('key self-start'),
          h.OnClick(Message.ClickedBack()),
        ],
        ['← Back'],
      ),
    ],
  )
}

const capturedView = (
  model: Model,
  take: StashedTake,
  step: SaveStep,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-4 border-t border-alu-dark px-1 pt-5')],
    [
      h.div(
        [h.Class('flex items-baseline justify-between')],
        [
          h.p(
            [h.Class('label')],
            [`Take captured · ${formatDuration(take.durationMs)}`],
          ),
          h.button(
            [
              h.Type('button'),
              h.Class('label hover:text-signal'),
              h.OnClick(Message.ClickedDiscard()),
            ],
            ['Discard'],
          ),
        ],
      ),
      SaveStep.match(step, {
        Choosing: () =>
          h.div(
            [h.Class('grid grid-cols-2 gap-3')],
            [
              h.button(
                [
                  h.Type('button'),
                  h.Class('key key-signal h-16'),
                  h.OnClick(Message.ClickedNewSong()),
                ],
                ['+ New song'],
              ),
              h.button(
                [
                  h.Type('button'),
                  h.Class('key key-ink h-16'),
                  h.OnClick(Message.ClickedAddToSong()),
                ],
                ['→ Add to song'],
              ),
            ],
          ),
        NamingSong: ({ title }) =>
          h.form(
            [
              h.Class('flex flex-col gap-3'),
              h.OnSubmit(Message.SubmittedNewSong()),
            ],
            [
              h.label(
                [h.Class('label'), h.For('new-song-title')],
                ['Song title'],
              ),
              h.input([
                h.Id('new-song-title'),
                h.Class('field'),
                h.Value(title),
                h.Autocomplete('off'),
                h.OnInput(value => Message.ChangedNewSongTitle({ value })),
              ]),
              h.div(
                [h.Class('flex gap-3')],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('key'),
                      h.OnClick(Message.ClickedBack()),
                    ],
                    ['← Back'],
                  ),
                  h.button(
                    [h.Type('submit'), h.Class('key key-signal flex-1')],
                    ['Save song'],
                  ),
                ],
              ),
            ],
          ),
        PickingSong: ({ query }) => songPickerView(model, query, h),
        Confirming: ({ title }) =>
          h.div(
            [h.Class('flex flex-col gap-3')],
            [
              h.p(
                [h.Class('text-lg')],
                ['Add this take to ', h.strong([], [title]), '?'],
              ),
              h.div(
                [h.Class('flex gap-3')],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('key'),
                      h.OnClick(Message.ClickedAddToSong()),
                    ],
                    ['Change'],
                  ),
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('key key-signal flex-1'),
                      h.OnClick(Message.ClickedConfirmAttach()),
                    ],
                    ['Confirm'],
                  ),
                ],
              ),
            ],
          ),
        Saving: ({ target }) =>
          h.p(
            [h.Class('label py-3'), h.AriaLive('polite')],
            [
              `Uploading to ${SaveTarget.match(target, {
                NewSong: ({ title }) => title,
                ExistingSong: ({ title }) => title,
              })}…`,
            ],
          ),
        Failed: ({ reason }) =>
          h.div(
            [h.Class('flex flex-col gap-3')],
            [
              h.p([h.Class('text-sm text-signal')], [reason]),
              h.p(
                [h.Class('text-sm text-ink-soft')],
                ['The take is kept on this device until it uploads.'],
              ),
              h.div(
                [h.Class('flex gap-3')],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('key'),
                      h.OnClick(Message.ClickedBack()),
                    ],
                    ['← Back'],
                  ),
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('key key-signal flex-1'),
                      h.OnClick(Message.ClickedRetrySave()),
                    ],
                    ['Retry upload'],
                  ),
                ],
              ),
            ],
          ),
      }),
    ],
  )

const byCapturedAtDescending = Order.flip(
  Order.mapInput(Order.Number, (take: StashedTake) => take.capturedAt),
)

const stashedView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isIdle = model.deck._tag === 'Ready' || model.deck._tag === 'MicBlocked'
  const unsaved = Array.sort(model.stashed, byCapturedAtDescending)
  if (!isIdle || Array.isReadonlyArrayEmpty(unsaved)) {
    return h.empty
  }
  return h.section(
    [h.Class('panel flex flex-col gap-2 p-4')],
    [
      h.h2(
        [h.Class('label text-signal')],
        [`${unsaved.length} unsaved on this device`],
      ),
      h.ul(
        [h.Class('divide-y divide-alu-dark')],
        Array.map(unsaved, take =>
          h.keyed('li')(
            take.id,
            [h.Class('flex items-center justify-between gap-3 py-2')],
            [
              h.span(
                [h.Class('text-sm')],
                [
                  `${defaultIdeaTitle(take.capturedAt)} · ${formatDuration(take.durationMs)}`,
                ],
              ),
              h.button(
                [
                  h.Type('button'),
                  h.Class('key'),
                  h.OnClick(Message.ClickedRecoverStashed({ id: take.id })),
                ],
                ['Save'],
              ),
            ],
          ),
        ),
      ),
    ],
  )
}

const noticeView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const blockedReason =
    model.deck._tag === 'MicBlocked'
      ? Option.some(model.deck.reason)
      : Option.none()
  return Option.match(
    Option.orElse(blockedReason, () => model.maybeNotice),
    {
      onNone: () => h.empty,
      onSome: notice =>
        h.div(
          [
            h.Role('alert'),
            h.Class(
              'flex items-start justify-between gap-3 rounded-lg border border-signal/40 bg-signal/10 px-3 py-2 text-sm',
            ),
          ],
          [
            h.span([], [notice]),
            h.button(
              [
                h.Type('button'),
                h.Class('label hover:text-signal'),
                h.OnClick(
                  model.deck._tag === 'MicBlocked'
                    ? Message.ClickedDiscard()
                    : Message.ClickedDismissNotice(),
                ),
              ],
              ['OK'],
            ),
          ],
        ),
    },
  )
}

export const view = Submodel.defineView<Model, Message>((model, h): Html =>
  h.div(
    [h.Class('mx-auto flex w-full max-w-xl flex-col gap-4')],
    [
      noticeView(model, h),
      h.section(
        [
          h.Class('panel flex flex-col gap-2 p-4 sm:p-5'),
          h.AriaLabel('Recorder'),
        ],
        [
          h.div(
            [h.Class('flex items-center justify-between pb-2')],
            [
              h.p([h.Class('label')], ['Capture']),
              h.a(
                [h.Href(libraryRouter()), h.Class('label hover:text-signal')],
                ['Songs →'],
              ),
            ],
          ),
          screenView(model, h),
          Deck.match(model.deck, {
            Captured: ({ take, step }) => capturedView(model, take, step, h),
            Ready: () => controlsView(model, h),
            Arming: () => controlsView(model, h),
            Recording: () => controlsView(model, h),
            Paused: () => controlsView(model, h),
            Stopping: () => controlsView(model, h),
            MicBlocked: () => controlsView(model, h),
          }),
        ],
      ),
      stashedView(model, h),
    ],
  ),
)
