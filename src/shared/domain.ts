import { Array, Duration, Effect, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

// IDENTIFIERS

export const SongId = Schema.String.pipe(Schema.brand('SongId'))
export type SongId = typeof SongId.Type

export const TakeId = Schema.String.pipe(Schema.brand('TakeId'))
export type TakeId = typeof TakeId.Type

export const AlbumId = Schema.String.pipe(Schema.brand('AlbumId'))
export type AlbumId = typeof AlbumId.Type

export const LyricVersionId = Schema.String.pipe(Schema.brand('LyricVersionId'))
export type LyricVersionId = typeof LyricVersionId.Type

export const FanId = Schema.String.pipe(Schema.brand('FanId'))
export type FanId = typeof FanId.Type

export const AgentKeyId = Schema.String.pipe(Schema.brand('AgentKeyId'))
export type AgentKeyId = typeof AgentKeyId.Type

// RELEASE

export const ReleaseStatus = Schema.Literals(['Private', 'Shadow', 'Released'])
export type ReleaseStatus = typeof ReleaseStatus.Type

export const releaseStatuses: ReadonlyArray<ReleaseStatus> = [
  'Private',
  'Shadow',
  'Released',
]

// TAKE

export const TakeSource = Schema.Literals(['Recording', 'Upload'])
export type TakeSource = typeof TakeSource.Type

export const Take = Schema.Struct({
  id: TakeId,
  songId: SongId,
  number: Schema.Number,
  maybeLabel: Schema.OptionFromNullOr(Schema.String),
  source: TakeSource,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  maybeDurationMs: Schema.OptionFromNullOr(Schema.Number),
  createdAt: Schema.Number,
  // When the artist shared this take in its song's Evolution. None means not
  // shared, which is every take until the artist shares it.
  maybeSharedAt: Schema.OptionFromNullOr(Schema.Number),
  // Public text shown with the take in its song's Evolution. The label stays
  // private.
  maybeLinerNote: Schema.OptionFromNullOr(Schema.String),
})
export type Take = typeof Take.Type

export const MAX_LINER_NOTE_LENGTH = 500

// ALBUM

export const Album = Schema.Struct({
  id: AlbumId,
  title: Schema.String,
  createdAt: Schema.Number,
})
export type Album = typeof Album.Type

// SONG

export const Song = Schema.Struct({
  id: SongId,
  title: Schema.String,
  status: ReleaseStatus,
  maybeAlbumId: Schema.OptionFromNullOr(AlbumId),
  maybeTrackNumber: Schema.OptionFromNullOr(Schema.Number),
  maybePrimaryTakeId: Schema.OptionFromNullOr(TakeId),
  // When the song last became Released (Unix epoch ms). Kept while it is
  // pulled back, and replaced when it is released again.
  maybeReleasedAt: Schema.OptionFromNullOr(Schema.Number),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
})
export type Song = typeof Song.Type

export const SongWithTakes = Schema.Struct({
  song: Song,
  takes: Schema.Array(Take),
})
export type SongWithTakes = typeof SongWithTakes.Type

// LYRICS

export const LyricVersion = Schema.Struct({
  id: LyricVersionId,
  songId: SongId,
  body: Schema.String,
  createdAt: Schema.Number,
})
export type LyricVersion = typeof LyricVersion.Type

export const SongDetail = Schema.Struct({
  song: Song,
  takes: Schema.Array(Take),
  lyricVersions: Schema.Array(LyricVersion),
  albums: Schema.Array(Album),
})
export type SongDetail = typeof SongDetail.Type

// LIBRARY

export const Library = Schema.Struct({
  songs: Schema.Array(SongWithTakes),
  albums: Schema.Array(Album),
})
export type Library = typeof Library.Type

// PROFILE

// NOTE: A link is only a label and a URL. Its platform (and icon) comes from
// the URL's hostname when it is shown; see ./links.ts.
export const ProfileLink = Schema.Struct({
  label: Schema.String,
  url: Schema.String,
})
export type ProfileLink = typeof ProfileLink.Type

export const MAX_BIO_LENGTH = 1000

// `maybePhotoUrl` is a path on this app's origin, a new one for every photo,
// so the image can be cached for good. The bio, links and photo are absent
// from catalogs older than v0.4, which read as none.
export const Profile = Schema.Struct({
  name: Schema.String,
  tagline: Schema.String,
  bio: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
  links: Schema.Array(ProfileLink).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  maybePhotoUrl: Schema.OptionFromNullOr(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
})
export type Profile = typeof Profile.Type

// RECORDER
// NOTE: The count-in is a silent countdown between pressing record and the
// take starting, so the artist has time to pick up an instrument.

export const DEFAULT_COUNT_IN_SECONDS = 3
export const MAX_COUNT_IN_SECONDS = 10

export const RecorderSettings = Schema.Struct({
  countInSeconds: Schema.Number,
})
export type RecorderSettings = typeof RecorderSettings.Type

// FRIENDS
// NOTE: Other Audetic sites the artist links to: a webring with no central
// registry. Published in the Open Doors manifest and catalog, and shown on
// the public page.

export const MAX_FRIENDS = 50

export const PublicFriend = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
})
export type PublicFriend = typeof PublicFriend.Type

// What the artist sees in Setup.
export const Friend = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  addedAt: Schema.Number,
  // When the friend's manifest was last read.
  maybeVerifiedAt: Schema.OptionFromNullOr(Schema.Number),
  // Whether that manifest listed this site back.
  listsBack: Schema.Boolean,
})
export type Friend = typeof Friend.Type

// PUBLIC CATALOG
// NOTE: The catalog is part of the Open Doors contract that Audetic Tapes and
// other apps read (packages/open-doors). Only add fields; never rename or
// remove one. src/worker/openDoors.test.ts checks it against the contract.

// One take of a released song's Evolution, as the public sees it: never its
// label, only its liner note.
export const EvolutionTake = Schema.Struct({
  takeId: TakeId,
  number: Schema.Number,
  recordedAt: Schema.Number,
  maybeDurationMs: Schema.OptionFromNullOr(Schema.Number),
  maybeLinerNote: Schema.OptionFromNullOr(Schema.String),
  isPrimary: Schema.Boolean,
})
export type EvolutionTake = typeof EvolutionTake.Type

export const PublicTrack = defineTaggedUnion({
  Playable: {
    songId: SongId,
    takeId: TakeId,
    title: Schema.String,
    maybeDurationMs: Schema.OptionFromNullOr(Schema.Number),
    maybeReleasedAt: Schema.OptionFromNullOr(Schema.Number),
    // Oldest take first. Empty unless the artist shared takes besides the
    // primary, and absent from sites older than v0.5.
    evolution: Schema.Array(EvolutionTake).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
  },
  ComingSoon: { songId: SongId, title: Schema.String },
})
export type PublicTrack = typeof PublicTrack.Type

export const PublicAlbum = Schema.Struct({
  album: Album,
  tracks: Schema.Array(PublicTrack),
})
export type PublicAlbum = typeof PublicAlbum.Type

export const Catalog = Schema.Struct({
  profile: Profile,
  albums: Schema.Array(PublicAlbum),
  singles: Schema.Array(PublicTrack),
  // Where fans collect this site in Audetic Tapes. None when the artist turned
  // Collect links off.
  maybeCollectUrl: Schema.OptionFromNullOr(Schema.String),
  // Absent from sites older than v0.5.
  friends: Schema.Array(PublicFriend).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
})
export type Catalog = typeof Catalog.Type

export const publicTracks = (catalog: Catalog): ReadonlyArray<PublicTrack> => [
  ...Array.flatMap(catalog.albums, ({ tracks }) => tracks),
  ...catalog.singles,
]

export const findPublicTrack = (
  catalog: Catalog,
  songId: SongId,
): Option.Option<PublicTrack> =>
  Array.findFirst(publicTracks(catalog), track => track.songId === songId)

// VIEWER

export const Viewer = defineTaggedUnion({
  Artist: { username: Schema.String },
  Fan: { id: FanId, username: Schema.String, fullName: Schema.String },
  Visitor: {},
})
export type Viewer = typeof Viewer.Type

// How long a sign-in lasts, counted from when it happened.
export const SESSION_TTL = Duration.days(30)

// FAN

export const MailingAddress = Schema.Struct({
  line1: Schema.String,
  line2: Schema.String,
  city: Schema.String,
  region: Schema.String,
  postalCode: Schema.String,
  country: Schema.String,
})
export type MailingAddress = typeof MailingAddress.Type

export const Fan = Schema.Struct({
  id: FanId,
  username: Schema.String,
  fullName: Schema.String,
  email: Schema.String,
  maybePhone: Schema.OptionFromNullOr(Schema.String),
  maybeMailingAddress: Schema.OptionFromNullOr(MailingAddress),
  createdAt: Schema.Number,
})
export type Fan = typeof Fan.Type

// FORMATTING

const pad2 = (value: number): string => String(value).padStart(2, '0')

// AGENT KEY
// NOTE: An agent key lets an AI agent act as the artist over MCP (/mcp) or the
// JSON API (Authorization: Bearer <secret>). Only its SHA-256 hash is stored;
// `prefix` is the first characters of the secret, shown so the artist can tell
// keys apart.

export const AgentKey = Schema.Struct({
  id: AgentKeyId,
  name: Schema.String,
  prefix: Schema.String,
  createdAt: Schema.Number,
  maybeLastUsedAt: Schema.OptionFromNullOr(Schema.Number),
})
export type AgentKey = typeof AgentKey.Type

// The one response that carries the secret. It is never shown again.
export const CreatedAgentKey = Schema.Struct({
  key: AgentKey,
  secret: Schema.String,
})
export type CreatedAgentKey = typeof CreatedAgentKey.Type

export const formatDuration = (milliseconds: number): string => {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${pad2(minutes)}:${pad2(seconds)}`
}

export const formatTakeNumber = (takeNumber: number): string =>
  `TK ${pad2(takeNumber)}`
