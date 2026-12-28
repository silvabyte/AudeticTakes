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
