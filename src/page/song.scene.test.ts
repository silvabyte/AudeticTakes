import { Option } from 'effect'
import {
  Command,
  change,
  click,
  expect,
  expectOutMessage,
  given,
  role,
  scene,
  text,
  withViewInputs,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Deck from '../deck'
import { type SongDetail, SongId, TakeId } from '../shared/domain'
import {
  Message,
  OutMessage,
  PrepareTakeFile,
  SaveLinerNote,
  SaveTakeFile,
  ShareSongLink,
  ShareTake,
  ShareTakeFile,
  init,
  update,
  view,
} from './song'

const songId = SongId.make('song-1')
const takeId = TakeId.make('take-3')

const detail: SongDetail = {
  song: {
    id: songId,
    title: 'Night Drive',
    status: 'Private',
    maybeAlbumId: Option.none(),
    maybeTrackNumber: Option.none(),
    maybePrimaryTakeId: Option.some(takeId),
    maybeReleasedAt: Option.none(),
    createdAt: 1_000,
    updatedAt: 1_000,
  },
  takes: [
    {
      id: takeId,
      songId,
      number: 3,
      maybeLabel: Option.some('slow'),
      source: 'Recording',
      mimeType: 'audio/webm;codecs=opus',
      sizeBytes: 4_000,
      maybeDurationMs: Option.some(60_000),
      createdAt: 1_000,
      maybeSharedAt: Option.none(),
      maybeLinerNote: Option.none(),
    },
  ],
  lyricVersions: [],
  albums: [],
}

const loaded = update(
  init(songId).model,
  Message.SucceededLoadSong({ detail }),
).model

const songView = withViewInputs(view, {
  isPlayerActive: false,
  deck: Deck.initModel(),
})()

const wav = new File(
  [new Uint8Array(2 * 1024 * 1024)],
  'Night Drive - TK 03 (slow).wav',
  {
    type: 'audio/wav',
  },
)

const prepared = (canShare: boolean) =>
  Message.SucceededPrepareTakeFile({
    takeId,
    file: wav,
    maybeNote: Option.none(),
    canShare,
  })

describe('song page downloads', () => {
  test('a take is prepared as a named file, then saved with a tap', () => {
    scene(
      { update, view: songView },
      given(loaded),
      click(role('button', { name: 'Download TK 03' })),
      expect(text('Preparing TK 03…')).toExist(),
      Command.resolve(PrepareTakeFile, prepared(false)),
      expect(text('Night Drive - TK 03 (slow).wav')).toExist(),
      expect(text('WAV · 2.0 MB')).toExist(),
      expect(role('button', { name: 'Share…' })).toBeAbsent(),
      click(role('button', { name: '↓ Save file' })),
      Command.resolve(SaveTakeFile, Message.CompletedSaveTakeFile()),
      click(role('button', { name: 'Close download' })),
      expect(text('Night Drive - TK 03 (slow).wav')).toBeAbsent(),
    )
  })

  test('phones that can share files offer the share sheet', () => {
    scene(
      { update, view: songView },
      given(loaded),
      click(role('button', { name: 'Download TK 03' })),
      Command.resolve(PrepareTakeFile, prepared(true)),
      click(role('button', { name: 'Share…' })),
      Command.resolve(ShareTakeFile, Message.CompletedShareTakeFile()),
      expect(text('Night Drive - TK 03 (slow).wav')).toExist(),
    )
  })

  test('a failed download can be retried', () => {
    scene(
      { update, view: songView },
      given(loaded),
      click(role('button', { name: 'Download TK 03' })),
      Command.resolve(
        PrepareTakeFile,
        Message.FailedPrepareTakeFile({
          takeId,
          reason: 'Could not fetch the audio. Try again.',
        }),
      ),
      expect(text('Could not fetch the audio. Try again.')).toExist(),
      click(role('button', { name: 'Retry' })),
      expect(text('Preparing TK 03…')).toExist(),
      Command.resolve(PrepareTakeFile, prepared(false)),
      expect(text('Night Drive - TK 03 (slow).wav')).toExist(),
    )
  })
})

const withStatus = (status: SongDetail['song']['status']) =>
  update(
    init(songId).model,
    Message.SucceededLoadSong({
      detail: { ...detail, song: { ...detail.song, status } },
    }),
  ).model

describe('song page share link', () => {
  test('a private song has no link to share', () => {
    scene(
      { update, view: songView },
      given(loaded),
      expect(role('button', { name: 'Share Night Drive' })).toBeAbsent(),
    )
  })

  test('a released song copies its public link', () => {
    scene(
      { update, view: songView },
      given(withStatus('Released')),
      click(role('button', { name: 'Share Night Drive' })),
      expect(text('Sharing…')).toExist(),
      Command.resolve(
        ShareSongLink,
        Message.CompletedShareSongLink({ outcome: 'Copied' }),
      ),
      expect(text('✓ Copied')).toExist(),
      expect(
        text('Link copied. It opens this song on your public page.'),
      ).toExist(),
    )
  })

  test('a failed copy shows the link to copy by hand', () => {
    scene(
      { update, view: songView },
      given(withStatus('Shadow')),
      click(role('button', { name: 'Share Night Drive' })),
      Command.resolve(
        ShareSongLink,
        Message.FailedShareSongLink({
          reason:
            'Couldn’t copy the link. Here it is: https://example.com/listen/song-1',
        }),
      ),
      expect(
        text(
          'Couldn’t copy the link. Here it is: https://example.com/listen/song-1',
        ),
      ).toExist(),
    )
  })
})

// EVOLUTION

const firstTakeId = TakeId.make('take-1')

const firstTake = {
  ...detail.takes[0]!,
  id: firstTakeId,
  number: 1,
  maybeLabel: Option.some('vox are flat'),
  maybeDurationMs: Option.some(95_000),
}

const sharedFirstTake = { ...firstTake, maybeSharedAt: Option.some(2_000) }

const withTakes = (
  status: SongDetail['song']['status'],
  takes: SongDetail['takes'],
) =>
  update(
    { ...init(songId).model, tab: 'Evolution' },
    Message.SucceededLoadSong({
      detail: {
        ...detail,
        song: { ...detail.song, status },
        takes,
      },
    }),
  ).model

describe('song page Evolution', () => {
  test('is off until the artist shares a take', () => {
    scene(
      { update, view: songView },
      given(withTakes('Released', [firstTake, detail.takes[0]!])),
      expect(role('tab', { name: 'Evolution off' })).toExist(),
      expect(text('Evolution is off')).toExist(),
      expect(role('switch', { name: 'Share TK 01 in Evolution' })).toHaveAttr(
        'aria-checked',
        'false',
      ),
      expect(role('switch', { name: 'Share TK 03 in Evolution' })).toBeAbsent(),
      expect(text('★ Primary')).toExist(),
      expect(role('button', { name: '▶ Play Evolution' })).toBeAbsent(),
    )
  })

  test('sharing a take of a private song previews what fans will hear', () => {
    scene(
      { update, view: songView },
      given(withTakes('Private', [firstTake, detail.takes[0]!])),
      click(role('switch', { name: 'Share TK 01 in Evolution' })),
      Command.resolve(
        ShareTake,
        Message.SucceededUpdateTake({ take: sharedFirstTake }),
      ),
      expect(role('tab', { name: 'Evolution 2' })).toExist(),
      expect(text('Fans will hear')).toExist(),
      expect(text('○ Not yet')).toExist(),
      expect(
        text(
          'Nothing is public until the song is Released. It is Private now.',
        ),
      ).toExist(),
      expect(
        role('list', { name: 'Fans hear these takes, in this order' }),
      ).toContainText('TK 01→TK 03 ★'),
      expect(role('switch', { name: 'Share TK 01 in Evolution' })).toHaveAttr(
        'aria-checked',
        'true',
      ),
    )
  })

  test('a shared take gets a public liner note; its label stays private', () => {
    scene(
      { update, view: songView },
      given(withTakes('Released', [sharedFirstTake, detail.takes[0]!])),
      expect(text('Fans hear')).toExist(),
      expect(text('● Live')).toExist(),
      expect(text(' · vox are flat (private)')).toExist(),
      change(
        role('textbox', { name: 'Liner note for TK 01, shown to fans' }),
        'Voice memo on the ferry',
      ),
      Command.resolve(
        SaveLinerNote,
        Message.SucceededUpdateTake({
          take: {
            ...sharedFirstTake,
            maybeLinerNote: Option.some('Voice memo on the ferry'),
          },
        }),
      ),
      expect(
        role('textbox', { name: 'Liner note for TK 01, shown to fans' }),
      ).toHaveValue('Voice memo on the ferry'),
    )
  })

  test('the dock plays the Evolution, oldest take first', () => {
    scene(
      { update, view: songView },
      given(withTakes('Released', [sharedFirstTake, detail.takes[0]!])),
      click(role('button', { name: '▶ Play Evolution' })),
      expectOutMessage(
        OutMessage.RequestedPlayback({
          queue: [
            {
              takeId: firstTakeId,
              title: 'Night Drive',
              detail: 'TK 01 · vox are flat',
              maybeDurationMs: Option.some(95_000),
            },
            {
              takeId,
              title: 'Night Drive',
              detail: 'TK 03 · Primary',
              maybeDurationMs: Option.some(60_000),
            },
          ],
          startIndex: 0,
        }),
      ),
    )
  })

  test('a failed share says why and changes nothing', () => {
    scene(
      { update, view: songView },
      given(withTakes('Released', [firstTake, detail.takes[0]!])),
      click(role('switch', { name: 'Share TK 01 in Evolution' })),
      Command.resolve(
        ShareTake,
        Message.FailedAction({ reason: 'No connection.' }),
      ),
      expect(text('No connection.')).toExist(),
      expect(role('switch', { name: 'Share TK 01 in Evolution' })).toHaveAttr(
        'aria-checked',
        'false',
      ),
    )
  })
})

// DELETING A TAKE

describe('deleting the primary take', () => {
  const onTakes = (
    status: SongDetail['song']['status'],
    takes: SongDetail['takes'],
  ) =>
    update(
      init(songId).model,
      Message.SucceededLoadSong({
        detail: { ...detail, song: { ...detail.song, status }, takes },
      }),
    ).model

  const confirmDeleting = (model: ReturnType<typeof onTakes>, prompt: string) =>
    scene(
      { update, view: songView },
      given(model),
      click(role('button', { name: 'Delete TK 03' })),
      expect(text(prompt)).toExist(),
    )

  test('of a released song names the shared take that replaces it', () => {
    confirmDeleting(
      onTakes('Released', [sharedFirstTake, detail.takes[0]!]),
      'Delete TK 03? The audio is removed for good. TK 01 becomes primary.',
    )
  })

  test('of a released song with nothing shared makes it a Teaser', () => {
    confirmDeleting(
      onTakes('Released', [firstTake, detail.takes[0]!]),
      'Delete TK 03? The audio is removed for good. The song goes back to a Teaser.',
    )
  })

  test('of a private song promotes the newest take', () => {
    confirmDeleting(
      onTakes('Private', [firstTake, detail.takes[0]!]),
      'Delete TK 03? The audio is removed for good. TK 01 becomes primary.',
    )
  })
})
