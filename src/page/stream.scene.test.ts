import { Option } from 'effect'
import {
  Command,
  altText,
  click,
  expect,
  expectOutMessage,
  given,
  role,
  scene,
  selector,
  text,
  withViewInputs,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  type Catalog,
  PublicTrack,
  SongId,
  TakeId,
  Viewer,
} from '../shared/domain'
import {
  Message,
  OutMessage,
  ShareSongLink,
  init,
  update,
  view,
} from './stream'

const nightDrive = SongId.make('song-night-drive')
const ghosts = SongId.make('song-ghosts')
const nightDriveTake = TakeId.make('take-1')

const catalog: Catalog = {
  profile: {
    name: 'The Wrens',
    tagline: '',
    bio: '',
    links: [],
    maybePhotoUrl: Option.none(),
  },
  albums: [],
  singles: [
    PublicTrack.Playable({
      songId: SongId.make('song-intro'),
      takeId: TakeId.make('take-0'),
      title: 'Intro',
      maybeDurationMs: Option.none(),
      maybeReleasedAt: Option.none(),
      evolution: [],
    }),
    PublicTrack.Playable({
      songId: nightDrive,
      takeId: nightDriveTake,
      title: 'Night Drive',
      maybeDurationMs: Option.some(180_000),
      maybeReleasedAt: Option.none(),
      evolution: [],
    }),
    PublicTrack.ComingSoon({ songId: ghosts, title: 'Ghosts' }),
  ],
  maybeCollectUrl: Option.none(),
  neighbors: [],
}

const loaded = (
  maybeLinkedSongId: Option.Option<SongId>,
  loadedCatalog: Catalog = catalog,
) =>
  update(
    init(maybeLinkedSongId).model,
    Message.SucceededLoadCatalog({ catalog: loadedCatalog }),
  ).model

const collectUrl =
  'https://tapes.audetic.link/c?site=https%3A%2F%2Fwrens.example'

const collectable: Catalog = {
  ...catalog,
  maybeCollectUrl: Option.some(collectUrl),
}

const streamView = withViewInputs(view, {
  viewer: Viewer.Visitor(),
  isPlayerActive: false,
})()

describe('public page song links', () => {
  test('a link to a song offers to play that song first', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.some(nightDrive))),
      expect(role('button', { name: '▶ Play Night Drive' })).toExist(),
      click(role('button', { name: '▶ Play Night Drive' })),
      expectOutMessage(
        OutMessage.RequestedPlayback({
          queue: [
            {
              takeId: TakeId.make('take-0'),
              title: 'Intro',
              detail: 'The Wrens · Single',
              maybeDurationMs: Option.none(),
            },
            {
              takeId: nightDriveTake,
              title: 'Night Drive',
              detail: 'The Wrens · Single',
              maybeDurationMs: Option.some(180_000),
            },
          ],
          startIndex: 1,
        }),
      ),
    )
  })

  test('a link to a teaser says it is coming soon', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.some(ghosts))),
      expect(text('“Ghosts” is coming soon.')).toExist(),
      expect(role('button', { name: '▶ Play all' })).toExist(),
    )
  })

  test('a link to a song that is not out says so', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.some(SongId.make('song-private')))),
      expect(
        text('That song isn’t out right now. Here’s everything that is.'),
      ).toExist(),
    )
  })

  test('every song can be shared, teasers too', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none())),
      click(role('button', { name: 'Share Ghosts' })),
      Command.resolve(
        ShareSongLink,
        Message.CompletedShareSongLink({ songId: ghosts, outcome: 'Copied' }),
      ),
      expect(
        text('Link copied. Paste it anywhere to share this song.'),
      ).toExist(),
    )
  })
})

describe('collecting in Audetic Tapes', () => {
  test('the display links fans to follow the artist in Tapes', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none(), collectable)),
      expect(role('link', { name: '+ Tapes' })).toHaveAttr('href', collectUrl),
    )
  })

  test('a song link collects that song', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.some(nightDrive), collectable)),
      expect(role('link', { name: '+ Tapes' })).toHaveAttr(
        'href',
        `${collectUrl}&song=${nightDrive}`,
      ),
    )
  })

  test('the link is gone when the artist turned it off', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none())),
      expect(role('link', { name: '+ Tapes' })).toBeAbsent(),
    )
  })
})

// EVOLUTION AND NEIGHBORS

const demoTake = TakeId.make('take-demo')

const withEvolution: Catalog = {
  ...collectable,
  singles: [
    PublicTrack.Playable({
      songId: nightDrive,
      takeId: nightDriveTake,
      title: 'Night Drive',
      maybeDurationMs: Option.some(180_000),
      maybeReleasedAt: Option.none(),
      evolution: [
        {
          takeId: demoTake,
          number: 1,
          recordedAt: Date.UTC(2026, 2, 3),
          maybeDurationMs: Option.some(95_000),
          maybeLinerNote: Option.some('Voice memo on the ferry.'),
          isPrimary: false,
        },
        {
          takeId: nightDriveTake,
          number: 4,
          recordedAt: Date.UTC(2026, 5, 1),
          maybeDurationMs: Option.some(180_000),
          maybeLinerNote: Option.none(),
          isPrimary: true,
        },
      ],
    }),
    PublicTrack.ComingSoon({ songId: ghosts, title: 'Ghosts' }),
  ],
  neighbors: [
    { origin: 'https://mara.band', name: 'Mara' },
    { origin: 'https://lowtide.workers.dev', name: 'Low Tide' },
  ],
}

const evolutionButton = role('button', {
  name: 'Evolution of Night Drive: hear how it grew',
})

describe('public page Evolution', () => {
  test('a song with an Evolution opens it to hear how it grew', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none(), withEvolution)),
      expect(evolutionButton).toHaveAttr('aria-expanded', 'false'),
      expect(text('Voice memo on the ferry.')).toBeAbsent(),
      click(evolutionButton),
      expect(evolutionButton).toHaveAttr('aria-expanded', 'true'),
      expect(text('Voice memo on the ferry.')).toExist(),
      expect(role('link', { name: '+ Tape' })).toHaveAttr(
        'href',
        `${collectUrl}&song=${nightDrive}&tape=evolution`,
      ),
      click(role('button', { name: 'Play Night Drive, TK 01' })),
      expectOutMessage(
        OutMessage.RequestedPlayback({
          queue: [
            {
              takeId: demoTake,
              title: 'Night Drive',
              detail: 'The Wrens · TK 01 · Evolution',
              maybeDurationMs: Option.some(95_000),
            },
            {
              takeId: nightDriveTake,
              title: 'Night Drive',
              detail: 'The Wrens · TK 04 · Evolution',
              maybeDurationMs: Option.some(180_000),
            },
          ],
          startIndex: 0,
        }),
      ),
      click(evolutionButton),
      expect(text('Voice memo on the ferry.')).toBeAbsent(),
    )
  })

  test('a song link opens its Evolution straight away', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.some(nightDrive), withEvolution)),
      expect(evolutionButton).toHaveAttr('aria-expanded', 'true'),
      expect(text('Voice memo on the ferry.')).toExist(),
    )
  })

  test('songs without one show no Evolution', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.some(nightDrive))),
      expect(evolutionButton).toBeAbsent(),
    )
  })
})

describe('public page neighbors', () => {
  test('lists the artist’s neighbors, opening each in a new tab', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none(), withEvolution)),
      expect(role('navigation', { name: 'Neighbors' })).toExist(),
      expect(role('link', { name: 'Mara (mara.band)' })).toHaveAttr(
        'href',
        'https://mara.band',
      ),
      expect(role('link', { name: 'Mara (mara.band)' })).toHaveAttr(
        'target',
        '_blank',
      ),
    )
  })

  test('shows nothing when there are none', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none())),
      expect(role('navigation', { name: 'Neighbors' })).toBeAbsent(),
    )
  })
})

const bandPage = (profile: Partial<Catalog['profile']>) =>
  update(
    init(Option.none()).model,
    Message.SucceededLoadCatalog({
      catalog: { ...catalog, profile: { ...catalog.profile, ...profile } },
    }),
  ).model

describe('the band page', () => {
  test('shows the photo, a link icon per link and the bio', () => {
    scene(
      { update, view: streamView },
      given(
        bandPage({
          bio: 'Three friends and a van.',
          links: [
            { label: '', url: 'https://instagram.com/wrens' },
            { label: 'Booking', url: 'mailto:book@wrens.example' },
          ],
          maybePhotoUrl: Option.some('/api/photos/abc'),
        }),
      ),
      expect(altText('The Wrens')).toHaveAttr('src', '/api/photos/abc'),
      expect(role('link', { name: 'Instagram' })).toHaveAttr(
        'href',
        'https://instagram.com/wrens',
      ),
      expect(role('link', { name: 'Instagram' })).toHaveAttr(
        'target',
        '_blank',
      ),
      expect(role('link', { name: 'Booking' })).toHaveAttr(
        'href',
        'mailto:book@wrens.example',
      ),
      expect(role('region', { name: 'About' })).toContainText(
        'Three friends and a van.',
      ),
    )
  })

  test('still looks finished with no photo, links or bio', () => {
    scene(
      { update, view: streamView },
      given(loaded(Option.none())),
      expect(role('heading', { name: 'The Wrens' })).toExist(),
      expect(selector('img')).toBeAbsent(),
      expect(role('list', { name: 'Links' })).toBeAbsent(),
      expect(role('region', { name: 'About' })).toBeAbsent(),
      expect(role('button', { name: '▶ Play all' })).toExist(),
    )
  })
})
