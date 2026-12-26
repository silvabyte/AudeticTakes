// GET /api/catalog: everything a site's public page shows. These schemas are
// the wire shape (JSON, nulls for absent values) of the fields readers may rely
// on. Sites may send more; readers ignore what they don't know.

import { Array, Schema } from 'effect'

export const PlayableTrack = Schema.TaggedStruct('Playable', {
  songId: Schema.String,
  // The song's primary take. Its audio is public: takeAudioPath(takeId).
  takeId: Schema.String,
  title: Schema.String,
  maybeDurationMs: Schema.NullOr(Schema.Number),
  // When the song was released, in Unix epoch milliseconds. Missing from sites
  // older than Takes v0.4.
  maybeReleasedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
})
export type PlayableTrack = typeof PlayableTrack.Type

// A teaser: listed publicly, not playable yet.
export const ComingSoonTrack = Schema.TaggedStruct('ComingSoon', {
  songId: Schema.String,
  title: Schema.String,
})
export type ComingSoonTrack = typeof ComingSoonTrack.Type

export const Track = Schema.Union([PlayableTrack, ComingSoonTrack])
export type Track = typeof Track.Type

export const Album = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  createdAt: Schema.Number,
})
export type Album = typeof Album.Type

export const CatalogAlbum = Schema.Struct({
  album: Album,
  tracks: Schema.Array(Track),
})
export type CatalogAlbum = typeof CatalogAlbum.Type

export const Profile = Schema.Struct({
  name: Schema.String,
  tagline: Schema.String,
})
export type Profile = typeof Profile.Type

export const Catalog = Schema.Struct({
  profile: Profile,
  albums: Schema.Array(CatalogAlbum),
  singles: Schema.Array(Track),
})
export type Catalog = typeof Catalog.Type

export const decodeCatalog = Schema.decodeUnknownSync(Catalog)

export const catalogTracks = (catalog: Catalog): ReadonlyArray<Track> => [
  ...Array.flatMap(catalog.albums, ({ tracks }) => tracks),
  ...catalog.singles,
]
