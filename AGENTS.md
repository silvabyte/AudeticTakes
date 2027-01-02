# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: false

## Project Notes

Audetic Takes is one product in the Audetic suite. One deployment serves one artist or band; there is no multi-tenancy.

### Vocabulary

- **Take**: one recording of a song (the spec calls it an _iteration_). Numbered per song: TK 01, TK 02, and so on.
- **Primary take**: the take that represents a song in playlists and on the public page.
- **Release status**: `Private`, `Shadow` or `Released`. The UI calls `Shadow` a **Teaser**: it is listed publicly but greyed out and unplayable.
- **Evolution**: the takes of a released song that the artist chose to share, played in order up to the primary take, each with an optional public **liner note**. Fans can stream them but not download them.
- **Friend**: another Audetic site the artist links to. Friends form a webring that Tapes Explore walks two hops deep.
- **Lyric version**: an immutable snapshot. Saving lyrics always adds a version and never edits one.
- **Viewer**: who is looking. `Artist` (credentials from deploy secrets), `Fan` (a row in `fans`) or `Visitor`.
- **Profile**: what the public page says about the artist: name, tagline, bio, links (label + URL; the platform and icon are read from the hostname by `src/shared/links.ts`, never stored) and one photo (R2 `photos/<id>`, a new id per photo, served immutable at `/api/photos/<id>`).
- **Site domain**: the optional `SITE_DOMAIN` (`src/shared/siteDomain.ts`). It names canonical URLs and makes www redirect to the bare domain. Deploys never manage custom domains (`alchemy.run.ts` leaves `domain` unset on purpose); the artist attaches them once in Cloudflare.
- **Deck**: the recorder (`src/deck.ts`). **Stash**: the on-device IndexedDB outbox for takes that are not uploaded yet (`src/stash.ts`).

### Layout

- `src/shared/` holds the domain schemas and the HttpApi definition, shared by the client and the Worker. Change the API here first.
- `src/worker/` is the Cloudflare Worker: Effect HttpApi handlers, a D1 store, R2 audio routes and auth. It is not Foldkit code, and `.oxlintrc.json` turns off the Foldkit model rules for it.
- `src/deck.ts` and `src/player.ts` live at the root of the Model so recording and playback survive navigation. The root informs them about resource lifecycle through exported `inform*` functions, folded with `Update.foldChild`.
- **Offline start**: the root's `Session` tells "the server says you're a visitor" (`Known`) from "the server didn't answer" (`Remembered`, `Unreached`, `SigningOut`). Never treat a failed request as signed out. `src/deviceMemory.ts` is a hint for choosing a screen, never a credential: keep tokens and names out of it, and every server check stays on the server. `public/sw.js` stores a page only together with the assets it names. `src/offline.test.ts` runs the whole app across closes and reopens.
- `migrations/` holds the D1 SQL. Add new numbered files and never edit applied ones.
- Take audio: browsers record WebM with jittery timestamps, no Duration and no Cues, which Safari plays choppily. `src/shared/webm.ts` rewrites it without re-encoding. The browser does this before upload (`src/api.ts`). The Worker accepts the browser's result, rewrites small files itself, and repairs older takes the first time they are streamed (`src/worker/playableAudio.ts`, R2 custom metadata `playback`). Keep Worker-side rewrites under `MAX_REWRITE_BYTES`, because the free plan allows 10 ms of CPU per request.

### Running

- `bun run dev` runs `alchemy dev` with local state (no Cloudflare account) at http://localhost:1337. Alchemy needs Node 24.11+ or 22.22+.
- `bun run deploy` deploys with state kept in Cloudflare.
- Uploads are capped at 95 MB, under the Workers request limit.

### Shipping changes to artists

Artists run forks. Every push to `main` that passes CI is released automatically: the **Release** workflow (`scripts/release.ts`) commits `Release vX.Y.Z` on top of it (version bump in `package.json`, which Setup shows, and the `## [Unreleased]` notes moved under the new version), tags it and publishes the GitHub Release. Never bump the version or tag by hand; set `package.json` in a change only to pick a version the rules wouldn't (such as 1.0.0). Releases reach forks through the weekly **Update Audetic Takes** pull request, or straight away on forks with `AUDETIC_AUTO_UPDATE=true` (`scripts/sync-upstream.sh`). The **Sync fork** fallback merges `main`. So:

- **Keep `main` releasable.** Every push to it ships as a release, and Sync fork can deliver anything on it.
- **Put musician-facing notes under `## [Unreleased]` in the same change.** Its headings pick the bump: `### Added`, `### Changed`, `### Deprecated` or `### Removed` make a minor release, anything else a patch.
- **Migrations are append-only.** Never edit, rename or delete a shipped file in `migrations/`; `bun run check:migrations` enforces this against the last tag. To drop or rename a column, release a version that stops using it first, and drop it in a later release.
- **Never change files an artist owns after shipping them.** `artist/` is the artist's: the updater keeps their copy whenever upstream also changed it. New theme tokens need defaults in `src/styles.css` and go into `artist/theme.css` only as comments in new releases.
- **New configuration needs a safe default.** An artist who merges without reading the notes must still get a working deploy. When a new secret is truly required, say so at the top of the CHANGELOG entry.
- **Changing `.github/workflows/`** sends artists without `AUDETIC_SYNC_TOKEN` down the manual Sync fork path. Batch workflow changes rather than drip them.
- **Every release gets a CHANGELOG entry written for musicians.** The update pull request shows it to them. A change with no Unreleased notes still releases, with a generic "small fixes" line.
- Deploys use the fixed Alchemy stage `production`, so a local `bun run deploy` and the fork's Deploy workflow update the same app.

## Open Doors (public contract)

Other apps read each Takes site through **Open Doors**: `/.well-known/audetic.json` (manifest), `/api/catalog`, `/feed.xml`, `/listen/:songId/audio` (redirects to the primary take) and public take audio. They are served from `src/worker/openDoors.ts`. **Audetic Tapes** is the fan app that reads them. It lives in its own repository, and its Locker relay is served from the same origin under `tapes.audetic.link/l/*`.

- The contract is `packages/open-doors` (`@audetic/open-doors`, a Bun workspace package): wire schemas, paths, Tapes link builders and JSON fixtures. Change the contract there first. **Additive only**: never rename or remove a manifest or catalog field. Add a fixture for each new shape and keep the old ones, because they stand for forks that haven't updated yet. `src/worker/openDoors.test.ts` checks what the Worker sends against the contract.
- Who may hear a take is decided in exactly one place, `takeVisibility` in `src/shared/visibility.ts` (re-exported as `Studio.takeVisibility`; the studio UI uses it to preview what fans hear). A take is `Primary`, `Evolution` or `Private`. The audio route, the catalog, the cache headers and the CORS headers all follow it. `Evolution` takes are public but stream-only: `?download` is refused unless the artist asks. Public responses get `Access-Control-Allow-Origin: *` and never `Allow-Credentials`. A response authorized by the artist's session, an agent key or a signed link gets no CORS headers.
- **Evolution** (`takes.shared_at`, `takes.liner_note`): the artist opts each take in. A shared take is public only while its song is `Released`; `shared_at` is never backfilled, so nothing turns public on upgrade. Labels stay private; liner notes are public. The catalog lists `evolution` on a `Playable` track only when some non-primary take is shared.
- **Friends** (`friends` table): artist-curated links to other Audetic sites, published in the manifest and catalog `friends`. Adding one reads its manifest from the Worker (`Studio.readManifest`: timeout, size cap, redirects followed to the final origin). A live site refuses friends, and redirect hops, on loopback or private-network hosts (`isPrivateNetworkUrl` in the contract); only a site itself served from such a host (local dev, `privateHostsAllowed`) accepts them, and tests run as `https://wrens.example`. `walkFriends` in the contract package is the two-hop walk Tapes Explore runs on the device; there is no central index.
- `TAPES_URL` is optional. Unset means `DEFAULT_TAPES_URL`, and `off` hides the **+ Tapes** link.
- Public addresses (the catalog's Tapes link, the manifest, the feed, song links) come from `linkOrigin` in `src/worker/requestOrigin.ts`: the artist's `SITE_DOMAIN` when set, else the request's origin. Friend checks ("that's your own site", "lists you") use `ownOrigins`, which holds both.

## Agent access

Every artist capability must also be an MCP tool (`src/worker/mcp.ts`). When you add a StudioGroup endpoint or another artist action, add the tool and its entry in `studioToolCoverage` / `otherToolCoverage`; the type check and `src/worker/mcp.test.ts` fail until you do. Tools and HTTP handlers share the business logic in `src/worker/studio.ts`: never duplicate it. Keep `/llms.txt` (`src/worker/agentDocs.ts`) accurate when routes or vocabulary change.

## Debugging production

When the artist reports a problem ("check Cloudflare for errors"), read the live app's Workers Logs:

```sh
mise exec node@24.24.0 -- bun run logs -- --since 1h --limit 200   # or --tail to stream
```

It reads the `production` stage. Every request is logged ("Sent HTTP response" with method, path, status), and failures log their full cause in place of that message. Credentials come from `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` in the environment, or a one-time `bunx alchemy profile edit --add Cloudflare` browser login (its default scopes include Workers Observability read). Deploy runs are in the fork's GitHub Actions (`gh run list -w Deploy`).

## Layout rules (Teenage Engineering-style device face)

Every screen is laid out like a device: a **display** (dark `lcd` panel) at the top holds identity and status and takes the spare height; the **content** scrolls in the middle; the **primary action** stays docked at the bottom in thumb reach (sticky, and it steps aside when the player bar is showing). Secondary actions go in the display's top corner. Keep type small and dense, labels in mono caps, no decorative space that pushes actions below the fold. `src/page/stream.ts` is the reference. Never use a native `<select>` for pickers: use `@foldkit/ui/listbox` styled as an `lcd` panel (see the scope menu in `src/page/library.ts`); native menus can't be styled and turn unreadable on dark displays.
