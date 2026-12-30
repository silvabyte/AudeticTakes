// Sites the artist's friends list that the artist doesn't: suggestions for
// new friends. Setup finds them in the browser (../friendSuggestions.ts)
// and the suggest_friends MCP tool in the Worker (../worker/studio.ts);
// both rank what a walk of the ring found with suggestionsFrom.

import { Array, Option, Order, Schema } from 'effect'

import {
  type Exploration,
  type ExploredSite,
  isPrivateNetworkUrl,
  normalizeOrigin,
} from '@audetic/open-doors'

export const FriendSuggestion = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  // The names of the friends that list it, in the artist's order.
  viaNames: Schema.Array(Schema.String),
})
export type FriendSuggestion = typeof FriendSuggestion.Type

export const MAX_SUGGESTIONS = 12

export interface SuggestionOptions {
  // How far from the walk's start the suggestions sit: 2 when the walk
  // starts at this site, 1 when it starts at its friends.
  readonly ringHops: number
  // Addresses that are this site, or already its friends.
  readonly excluded: ReadonlyArray<string>
  // Whether sites on private addresses (localhost, 192.168.x.x) may be
  // suggested: only when this site is on one too, in local development.
  readonly privateHosts: boolean
}

const byListers = Order.flip(
  Order.mapInput(Order.Number, (site: ExploredSite) =>
    Array.length(site.listedBy),
  ),
)

// Sites listed by the most friends come first; ties keep the order the
// walk found them in, which follows the artist's order of friends.
export const suggestionsFrom = (
  exploration: Exploration,
  { ringHops, excluded, privateHosts }: SuggestionOptions,
): ReadonlyArray<FriendSuggestion> => {
  const excludedOrigins = Array.getSomes(Array.map(excluded, normalizeOrigin))
  const nameOf = (origin: string): string =>
    Option.match(
      Array.findFirst(exploration.sites, site => site.origin === origin),
      { onNone: () => origin, onSome: site => site.name },
    )
  const candidates = Array.filter(
    exploration.sites,
    site =>
      site.hops === ringHops &&
      !Array.contains(excludedOrigins, site.origin) &&
      (privateHosts || !isPrivateNetworkUrl(site.origin)),
  )
  return Array.map(
    Array.take(Array.sort(candidates, byListers), MAX_SUGGESTIONS),
    site => ({
      origin: site.origin,
      name: site.name,
      viaNames: Array.map(site.listedBy, nameOf),
    }),
  )
}
