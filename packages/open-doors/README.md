# @audetic/open-doors

The public contract between an **Audetic Takes** site (one per artist) and the apps that read it, starting with **Audetic Tapes**, the fan app. Takes serves it; Tapes and anything else may read it. Audio always streams from the artist's own site.

It holds Effect Schemas for the wire shapes, the paths and link builders, and JSON fixtures. Takes and Tapes each run a contract test against the fixtures, so neither can drift from the other unnoticed.

## What a site serves

All of these are public `GET`s with `Access-Control-Allow-Origin: *` and never `Allow-Credentials`.

| Path                        | What                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/.well-known/audetic.json` | The `Manifest`: name, tagline, origin, catalog and feed URLs, neighbors, `evolution`, software name and version. Cached for an hour.                                   |
| `/api/catalog`              | The `Catalog`: profile, albums and singles. Released songs are `Playable` (with their primary take and, from Takes v0.4, `maybeReleasedAt`); teasers are `ComingSoon`. |
| `/feed.xml`                 | RSS 2.0 with the Podcasting 2.0 namespace (`podcast:medium` `music`). One item per released song, GUID `<origin>/song/<songId>`.                                       |
| `/listen/<songId>/audio`    | The song's audio right now: a short-lived redirect to its primary take. Only for released songs.                                                                       |
| `/api/takes/<takeId>/audio` | A public take's audio, with HTTP range support. Cross-origin reads get `Content-Range`, `Content-Length`, `Accept-Ranges` and `ETag` exposed.                          |

A take is public only when its song is Released and it is the song's primary take. Anything else answers 404 with no CORS headers.

## Links into Tapes

`collectSiteUrl(tapesUrl, origin)` and `collectSongUrl(tapesUrl, origin, songId)` build `https://tapes.audetic.link/c?site=<origin>[&song=<songId>]`. `DEFAULT_TAPES_URL` is Mat's Tapes. A site can point its links at another Tapes (`TAPES_URL`) or turn them off.

## Changing the contract

Additive only. Bump the manifest's `v` when a new version adds something readers may want to detect. Readers ignore unknown fields and treat missing optional fields as absent (no `maybeReleasedAt` on a v0.3 site is not an error). Never rename or remove a field; add a new one and stop sending the old one in a later major version.

Add a fixture for every new shape, and keep the old fixtures: they are the sites still out there.
