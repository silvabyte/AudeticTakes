// Who may hear a take without signing in: the one rule. The Worker's audio
// route, catalog, feed, manifest and CORS headers all follow it (through
// src/worker/studio.ts), and the studio uses it to preview a song's Evolution
// exactly as fans will hear it. Change it here and nowhere else.
//
// Nothing is public unless its song is Released. Then its primary take is
// public, and so is any take the artist shared in the song's Evolution, for
// streaming only: only the primary may be downloaded. A shared take of a song
// that is not Released stays private until it is.

import { Array, Option, Order } from 'effect'

import { type EvolutionTake, type Song, type Take } from './domain'

export type TakeVisibility = 'Primary' | 'Evolution' | 'Private'

export const takeVisibility = (song: Song, take: Take): TakeVisibility => {
  if (song.status !== 'Released' || take.songId !== song.id) {
    return 'Private'
  }
  if (Option.contains(song.maybePrimaryTakeId, take.id)) {
    return 'Primary'
  }
  return Option.isSome(take.maybeSharedAt) ? 'Evolution' : 'Private'
}

export const isPublic = (visibility: TakeVisibility): boolean =>
  visibility !== 'Private'

const byNumber = Order.mapInput(Order.Number, (take: Take) => take.number)

// A released song's Evolution as the public sees it, oldest take first: the
// takes the artist shared plus the primary. Empty when nothing besides the
// primary is shared, so a song with no Evolution looks as it always did. For
// a song that is not Released, it is empty too; see evolutionPreview.
export const evolutionOf = (
  song: Song,
  takes: ReadonlyArray<Take>,
): ReadonlyArray<EvolutionTake> => {
  const visible = Array.filter(takes, take =>
    isPublic(takeVisibility(song, take)),
  )
  const hasShared = Array.some(
    visible,
    take => takeVisibility(song, take) === 'Evolution',
  )
  return hasShared
    ? Array.map(Array.sort(visible, byNumber), (take): EvolutionTake => ({
        takeId: take.id,
        number: take.number,
        recordedAt: take.createdAt,
        maybeDurationMs: take.maybeDurationMs,
        maybeLinerNote: take.maybeLinerNote,
        isPrimary: takeVisibility(song, take) === 'Primary',
      }))
    : []
}

// What fans will hear of a song's Evolution once it is Released, whatever its
// status now.
export const evolutionPreview = (
  song: Song,
  takes: ReadonlyArray<Take>,
): ReadonlyArray<EvolutionTake> =>
  evolutionOf({ ...song, status: 'Released' }, takes)

// What a song becomes once one of its takes is deleted. Deleting the primary
// take of a Released song must never make a private take public: the newest
// shared take becomes primary, and with none shared the song drops to a
// Teaser (Shadow), with its newest remaining take as a still-private primary.
// Any other song just gets its newest remaining take as primary.
export interface SongAfterDelete {
  readonly status: Song['status']
  readonly maybePrimaryTakeId: Option.Option<Take['id']>
}

export const songAfterTakeDeleted = (
  song: Song,
  takes: ReadonlyArray<Take>,
  deletedTakeId: Take['id'],
): SongAfterDelete => {
  if (!Option.contains(song.maybePrimaryTakeId, deletedTakeId)) {
    return { status: song.status, maybePrimaryTakeId: song.maybePrimaryTakeId }
  }
  const remaining = Array.sort(
    Array.filter(takes, take => take.id !== deletedTakeId),
    Order.flip(byNumber),
  )
  const newestId = (candidates: ReadonlyArray<Take>) =>
    Option.map(Array.head(candidates), take => take.id)
  if (song.status !== 'Released') {
    return { status: song.status, maybePrimaryTakeId: newestId(remaining) }
  }
  const maybeShared = newestId(
    Array.filter(remaining, take => Option.isSome(take.maybeSharedAt)),
  )
  return Option.isSome(maybeShared)
    ? { status: 'Released', maybePrimaryTakeId: maybeShared }
    : { status: 'Shadow', maybePrimaryTakeId: newestId(remaining) }
}
