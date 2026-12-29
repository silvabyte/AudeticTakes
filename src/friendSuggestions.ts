// Friend suggestions for Setup, found in the browser: it walks the ring two
// hops out from this site, reading each manifest straight from its site
// (Open Doors manifests are readable from any origin). Nothing goes through
// the Worker, so exploring costs it no requests.

import { Array, Duration, Effect, Option } from 'effect'

import {
  type Exploration,
  type ExploredSite,
  decodeManifest,
  isPrivateNetworkUrl,
  manifestUrl,
  walkFriends,
} from '@audetic/open-doors'

import {
  type FriendSuggestion,
  suggestionsFrom,
} from './shared/friendSuggestions'

const MANIFEST_TIMEOUT = Duration.seconds(8)

export const readManifestInBrowser = (origin: string) =>
  Effect.tryPromise({
    try: async signal => {
      // NOTE: Browsers may keep a manifest for an hour, this site's own
      // included. Without `no-cache`, exploring after adding or removing a
      // friend would walk the old list.
      const response = await fetch(manifestUrl(origin), {
        signal,
        cache: 'no-cache',
        headers: { accept: 'application/json' },
      })
      if (!response.ok) {
        throw new Error(`${origin} answered ${response.status}`)
      }
      return decodeManifest(await response.json())
    },
    catch: () => new Error(`Couldn’t read ${origin}`),
  }).pipe(Effect.timeout(MANIFEST_TIMEOUT))

// NOTE: The walk starts from this site, so its own manifest names the
// address it publishes (its own domain, when it has one). A friend listing
// that address, or the one Setup is open on, is listing this site.
export const suggestFriends = (
  exploration: Exploration,
): ReadonlyArray<FriendSuggestion> =>
  suggestionsFrom(exploration, {
    ringHops: 2,
    // NOTE: Setup in local development runs on localhost, where friends on
    // private addresses are allowed; a live site never suggests them.
    privateHosts: Array.some(
      Array.filter(exploration.sites, site => site.hops === 0),
      site => isPrivateNetworkUrl(site.origin),
    ),
    excluded: Array.flatMap(
      Array.filter(exploration.sites, site => site.hops === 0),
      (site: ExploredSite) => [
        site.origin,
        ...Option.toArray(
          Option.map(site.maybeManifest, manifest => manifest.url),
        ),
      ],
    ),
  })

// Walks two hops out from `ownOrigin`, the address Setup is open on.
export const exploreFrom = (ownOrigin: string) =>
  Effect.map(
    walkFriends({
      from: [ownOrigin],
      readManifest: readManifestInBrowser,
      hops: 2,
    }),
    exploration => ({
      suggestions: suggestFriends(exploration),
      unreachableCount: Array.length(
        Array.filter(exploration.unreachable, origin => origin !== ownOrigin),
      ),
    }),
  )
