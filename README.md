# Audetic Takes

A pocket recorder and release desk for one artist or band. Part of the Audetic suite.

Catch a song idea the moment it arrives: open the app, press the big orange button, and stop when you're done. The take becomes a new song, or the next take of a song you already have. Back home, you shape songs (takes, lyrics with full history, albums) and decide what the public hears:

| Release status | In your studio | On your public page |
| --- | --- | --- |
| **Private** | Everything | Hidden |
| **Teaser** (shadow release) | Everything | Listed, greyed out, marked *Soon* |
| **Released** | Everything | Playable (the primary take) |

Fans can sign up from the public page. You see who they are, including their mailing address for swag, under **Setup**.

Each deployment belongs to one artist. There are no shared tenants: you deploy your own copy to your own Cloudflare account, and it's yours.

## Deploy your own

You need [Bun](https://bun.sh), Node 24.11+ (or 22.22+), and a Cloudflare account. Cloudflare's free plan covers small catalogs.

```sh
git clone https://github.com/silvabyte/AudeticTakes.git
cd AudeticTakes
bun install

cp .env.example .env               # set your artist username, password and name
bunx alchemy profile edit --add Cloudflare   # one-time: connect your Cloudflare account
bun run deploy
```

The deploy prints your URL. Open it, go to `/signin`, and sign in with the username and password from `.env`. Change the artist name and tagline under **Setup**.

Add the app to your phone's home screen. It runs as an installed app and opens straight to the recorder.

To redeploy after pulling changes, run `bun run deploy` again. To remove everything, including the database and every recording, run `bun run destroy`.

## What it runs on

The stack is CAFE: **C**loudflare, **A**lchemy, **F**oldkit, **E**ffect.

- **Foldkit** (Elm architecture on Effect) for the installable app. Everything is in `src/`.
- **Effect HttpApi** on a Cloudflare **Worker** for the API, typed end to end. The schema in `src/shared/api.ts` is shared by the client and the Worker.
- **D1** (SQLite) holds songs, takes, lyric versions, albums, fans and sessions. The schema is in `migrations/`.
- **R2** holds the audio. Takes stream with HTTP range requests, so seeking works.
- **Alchemy** declares all of it in `alchemy.run.ts` and deploys it with one command.

### Built for the field

- The recorder captures raw audio, with echo cancellation, noise suppression and auto-gain off. It uses Opus at 160 kbps where the browser supports it.
- Every take is written to the device (IndexedDB) the moment you stop. If the upload fails (no signal at a trailhead), the take stays on the phone and the recorder offers to retry. A take is removed from the device only after the server confirms it.
- Recording keeps running while you browse your songs. A red counter in the header takes you back.

### Security

- The artist account lives in deploy secrets, not the database. Fan passwords are hashed with PBKDF2-SHA256.
- Sessions are random tokens. Only their SHA-256 is stored. The cookie is HttpOnly, Secure and SameSite=Lax.
- Cross-site writes are refused.
- Public audio requests are served only for the primary take of a released song.

## Develop

```sh
cp .env.example .env
bun run dev          # the whole stack locally (Worker, D1, R2, app) at http://localhost:1337
bun run test
bun run typecheck
bun run lint
```

`bun run dev` keeps its state on disk and needs no Cloudflare account.

## Roadmap

- Fan-gated listening (sign up to hear)
- Support: Stripe tips and memberships (one-time, monthly, annual)
- Waveforms, trimming and take comparison
- Background sync of stashed takes
