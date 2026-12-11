# Audetic Takes

A pocket recorder and release desk for one artist or band. Part of the Audetic suite.

Catch a song idea the moment it arrives: open the app, press the big orange button, and stop when you're done. The take becomes a new song, or the next take of a song you already have. Back home, you shape songs (takes, lyrics with full history, albums) and decide what the public hears:

| Release status              | In your studio | On your public page               |
| --------------------------- | -------------- | --------------------------------- |
| **Private**                 | Everything     | Hidden                            |
| **Teaser** (shadow release) | Everything     | Listed, greyed out, marked _Soon_ |
| **Released**                | Everything     | Playable (the primary take)       |

Fans can sign up from the public page. You see who they are, including their mailing address for swag, under **Setup**.

Each deployment belongs to one artist. There are no shared tenants: you deploy your own copy to your own Cloudflare account, and it's yours.

## Deploy your own

You need a GitHub account and a Cloudflare account. Cloudflare's free plan covers small catalogs. There is nothing to install.

1. **Fork** this repository on GitHub, then open the **Actions** tab of your fork and enable workflows.
2. **Get Cloudflare ready.** In the Cloudflare dashboard (the quick search, Ctrl K, finds each page by name):
   - Open **R2 Object Storage** and enable it. The free tier is enough, though Cloudflare may ask for a payment method.
   - Open **API Tokens** (under your profile), create a token from the **Edit Cloudflare Workers** template, and add two permissions: **Account → D1 → Edit** and **Account → Secrets Store → Edit**. Under _Account Resources_, select your account.
   - Copy your **Account ID** from **Account home** (the ⋯ menu next to the account name).

   The first deploy also gives a new account its `workers.dev` address, where the app will live. It's named after your fork (for example `yourname-yourband.workers.dev`) unless you set `WORKERS_SUBDOMAIN` below.

3. **Add your settings** in your fork under _Settings → Secrets and variables → Actions_:

   | Kind     | Name                    | Value                               |
   | -------- | ----------------------- | ----------------------------------- |
   | Secret   | `CLOUDFLARE_API_TOKEN`  | the token from step 2               |
   | Secret   | `CLOUDFLARE_ACCOUNT_ID` | your account ID                     |
   | Secret   | `ARTIST_USERNAME`       | the username you'll sign in with    |
   | Secret   | `ARTIST_PASSWORD`       | a long password                     |
   | Variable | `ARTIST_NAME`           | your artist or band name (optional) |
   | Variable | `WORKERS_SUBDOMAIN`     | your `workers.dev` name (optional)  |

4. Under _Settings → Actions → General_, turn on **Allow GitHub Actions to create and approve pull requests**. This lets updates arrive as pull requests.
5. **Deploy:** on the Actions tab, open **Deploy** and click **Run workflow**. When it finishes, the log shows your app's URL. If Cloudflare isn't ready, the **Check Cloudflare** step fails first and lists exactly what to fix.

Open the URL, go to `/signin`, and sign in. Change your name and tagline under **Setup**. On your phone, add the app to the home screen: it opens straight to the recorder.

### Make it look like you

Colors and fonts live in [`artist/`](artist/README.md). Updates never touch that folder. Commit a change there, and the Deploy workflow ships it.

### Getting updates

Every Monday your fork checks for a new Audetic Takes release. When there is one, it opens a pull request named **Update Audetic Takes to vX.Y.Z**. The pull request lists what changed and keeps your `artist/` files as they are. **Merge it, and the Deploy workflow ships the update.** Your songs, takes and fans carry over: database changes apply themselves during the deploy. You can also check for a release right away from **Sync upstream** on the Actions tab.

Sometimes the update arrives as an issue instead of a pull request:

- **The update changes the GitHub workflows themselves.** GitHub doesn't let the automatic updater push those changes. Click **Sync fork → Update branch** on your fork's page instead. To get these updates as pull requests in future, add a fine-grained personal access token as the secret `AUDETIC_SYNC_TOKEN`, with **Contents**, **Pull requests** and **Workflows** set to read and write.
- **You changed a file outside `artist/` that the update also changed.** The issue names the files. Resolve the conflict with **Sync fork**, or ask for help.

Your running version, with a link to what's new, is at the bottom of **Setup**.

### From your computer instead

Deploying from a computer works too, and updates the same app the workflow deploys:

```sh
bun install
cp .env.example .env      # artist username, password and name
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... bun run deploy
```

`bun run destroy` removes the app and **everything in it**, including every recording.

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
bun run check:migrations   # migrations must be append-only
bun run test:sync          # the fork updater, against simulated repositories
```

Releasing: add a `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`, commit it, then run `bun run release X.Y.Z` and push the tag. The tag creates the GitHub Release, and forks are offered the update the next Monday.

`bun run dev` keeps its state on disk and needs no Cloudflare account.

## Roadmap

- Hosted setup: Audetic deploys and updates your copy for you
- Fan-gated listening (sign up to hear)
- Support: Stripe tips and memberships (one-time, monthly, annual)
- Waveforms, trimming and take comparison
- Background sync of stashed takes

## License

[MIT](LICENSE). Fork it, deploy it, make it yours.
