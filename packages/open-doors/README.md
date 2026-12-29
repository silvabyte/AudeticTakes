# @audetic/open-doors

The public contract between an **Audetic Takes** site (one per artist) and the apps that read it, starting with **Audetic Tapes**, the fan app. Takes serves it; Tapes and anything else may read it. Audio always streams from the artist's own site.

It holds Effect Schemas for the wire shapes, the paths and link builders, and JSON fixtures. Takes and Tapes each run a contract test against the fixtures, so neither can drift from the other unnoticed.

## What a site serves

All of these are public `GET`s with `Access-Control-Allow-Origin: *` and never `Allow-Credentials`.

| Path                        | What                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/.well-known/audetic.json` | The `Manifest`: name, tagline, origin, catalog and feed URLs, friends, `evolution`, software name and version. Cached for an hour.                                                                            |
| `/api/catalog`              | The `Catalog`: profile, albums, singles and (from v0.5) `friends`. Released songs are `Playable` (with their primary take, from v0.4 `maybeReleasedAt`, and from v0.5 `evolution`); teasers are `ComingSoon`. |
| `/feed.xml`                 | RSS 2.0 with the Podcasting 2.0 namespace (`podcast:medium` `music`). One item per released song, GUID `audetic-takes:song:<songId>`, the same whatever address the feed is read at.                          |
| `/listen/<songId>/audio`    | The song's audio right now: a short-lived redirect to its primary take. Only for released songs.                                                                                                              |
| `/api/takes/<takeId>/audio` | A public take's audio, with HTTP range support. Cross-origin reads get `Content-Range`, `Content-Length`, `Accept-Ranges` and `ETag` exposed.                                                                 |

A take is public only when its song is Released and it is either the song's primary take or a take the artist shared in the song's Evolution. Evolution takes are stream-only: `?download` answers 403, and they are cached for an hour rather than a day. Anything else answers 404 with no CORS headers.

## Evolution

`Playable.evolution` lists the takes fans may hear, oldest first by take number, ending at (or passing through) the primary take, which has `isPrimary: true`. Each has `takeId`, `number`, `recordedAt`, `maybeDurationMs` and `maybeLinerNote`. It is empty (or missing, on sites before v0.5) unless the artist shared at least one non-primary take. `evolutionOf(track)` reads it with the default applied. The manifest's `evolution` is `true` when any song has one.

## Friends

The manifest and catalog list `friends`, each `{ origin, name }`, in the artist's order. They make a webring with no central index: `walkFriends({ from, readManifest })` walks it breadth-first, two hops by default, reading each manifest at most once (and none for the outer ring). Each `ExploredSite` says how far it is, who listed it, and whether a pair list each other (`mutualWith`). Bring your own `readManifest` (for Tapes, a `fetch` of `manifestUrl(origin)`); sites that fail to load are collected in `unreachable`, never thrown. `normalizeOrigin(input)` turns `mara.band` or a pasted page link into `https://mara.band`, `listsFriend(manifest, origin)` checks a listing, and `siteName(name, fallback)` makes a name from someone else's manifest safe to show (one line, no control or bidi characters, at most 100 characters). Readers should apply it to every name they display; `walkFriends` already does. `isPrivateNetworkUrl(url)` says whether an address points at this machine or a private network (localhost, `192.168.x.x`, `[::1]`, `nas.local`, a one-word name). Takes refuses such friends on a live site; readers on a public network should skip them too.

## Links into Tapes

`collectSiteUrl(tapesUrl, origin)` and `collectSongUrl(tapesUrl, origin, songId)` build `https://tapes.audetic.link/c?site=<origin>[&song=<songId>]`. `collectEvolutionUrl(tapesUrl, origin, songId)` adds `&tape=evolution`, asking Tapes to collect the song's Evolution as a tape. `DEFAULT_TAPES_URL` is Mat's Tapes. A site can point its links at another Tapes (`TAPES_URL`) or turn them off.

## Changing the contract

Additive only. Bump the manifest's `v` when a new version adds something readers may want to detect. Readers ignore unknown fields and treat missing optional fields as absent (no `maybeReleasedAt` on a v0.3 site is not an error). Never rename or remove a field; add a new one and stop sending the old one in a later major version.

Add a fixture for every new shape, and keep the old fixtures: they are the sites still out there.
