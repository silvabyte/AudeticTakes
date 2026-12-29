// Neighbor suggestions for Setup, found in the browser: it walks the ring two
// hops out from this site, reading each manifest straight from its site
// (Open Doors manifests are readable from any origin). Nothing goes through
// the Worker, so exploring costs it no requests.

import { Array, Duration, Effect, Option } from 'effect'

import {
  type Exploration,
  type ExploredSite,
  decodeManifest,
  manifestUrl,
  walkNeighbors,
} from '@audetic/open-doors'

import {
  type NeighborSuggestion,
  suggestionsFrom,
} from './shared/neighborSuggestions'

const MANIFEST_TIMEOUT = Duration.seconds(8)

export const readManifestInBrowser = (origin: string) =>
  Effect.tryPromise({
    try: async signal => {
      const response = await fetch(manifestUrl(origin), {
        signal,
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
// address it publishes (its own domain, when it has one). A neighbor listing
// that address, or the one Setup is open on, is listing this site.
export const suggestNeighbors = (
  exploration: Exploration,
): ReadonlyArray<NeighborSuggestion> =>
  suggestionsFrom(exploration, {
    ringHops: 2,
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
    walkNeighbors({
      from: [ownOrigin],
      readManifest: readManifestInBrowser,
      hops: 2,
    }),
    exploration => ({
      suggestions: suggestNeighbors(exploration),
      unreachableCount: Array.length(
        Array.filter(exploration.unreachable, origin => origin !== ownOrigin),
      ),
    }),
  )
