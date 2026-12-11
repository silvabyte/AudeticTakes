# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: false

## Project Notes

Audetic Takes is one product in the Audetic suite. One deployment serves one artist or band; there is no multi-tenancy.

### Vocabulary

- **Take**: one recording of a song (the spec calls it an *iteration*). Numbered per song: TK 01, TK 02, and so on.
- **Primary take**: the take that represents a song in playlists and on the public page.
- **Release status**: `Private`, `Shadow` or `Released`. The UI calls `Shadow` a **Teaser**: it is listed publicly but greyed out and unplayable.
- **Lyric version**: an immutable snapshot. Saving lyrics always adds a version and never edits one.
- **Viewer**: who is looking. `Artist` (credentials from deploy secrets), `Fan` (a row in `fans`) or `Visitor`.
- **Deck**: the recorder (`src/deck.ts`). **Stash**: the on-device IndexedDB outbox for takes that are not uploaded yet (`src/stash.ts`).

### Layout

- `src/shared/` holds the domain schemas and the HttpApi definition, shared by the client and the Worker. Change the API here first.
- `src/worker/` is the Cloudflare Worker: Effect HttpApi handlers, a D1 store, R2 audio routes and auth. It is not Foldkit code, and `.oxlintrc.json` turns off the Foldkit model rules for it.
- `src/deck.ts` and `src/player.ts` live at the root of the Model so recording and playback survive navigation. The root informs them about resource lifecycle through exported `inform*` functions, folded with `Update.foldChild`.
- `migrations/` holds the D1 SQL. Add new numbered files and never edit applied ones.

### Running

- `bun run dev` runs `alchemy dev` with local state (no Cloudflare account) at http://localhost:1337. Alchemy needs Node 24.11+ or 22.22+.
- `bun run deploy` deploys with state kept in Cloudflare.
- Uploads are capped at 95 MB, under the Workers request limit.
