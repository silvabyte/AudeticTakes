import * as Alchemy from 'alchemy'
import { Config } from 'effect'
import * as Effect from 'effect/Effect'

import * as Cloudflare from '@alchemy.run/cloudflare'

// One self-contained deployment per artist or band: a D1 database for the
// catalog, an R2 bucket for audio, and one Worker that serves the PWA and the
// /api routes from the same origin.

export const Database = Cloudflare.D1.Database('Database', {
  migrations: './migrations',
})

export const Audio = Cloudflare.R2.Bucket('Audio')

export default Alchemy.Stack(
  'AudeticTakes',
  {
    providers: Cloudflare.providers(),
    // NOTE: `bun run dev` keeps state on disk so local development needs no
    // Cloudflare account; deploys keep state in Cloudflare so any machine can
    // redeploy the same stack.
    state:
      process.env.AUDETIC_LOCAL_STATE === '1'
        ? Alchemy.localState()
        : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const database = yield* Database
    const audio = yield* Audio

    const site = yield* Cloudflare.Website.Foldkit('Takes', {
      main: 'src/worker/index.ts',
      env: {
        DB: database,
        AUDIO: audio,
        ARTIST_NAME: Config.String('ARTIST_NAME').pipe(
          Config.withDefault('My Band'),
        ),
        ARTIST_USERNAME: Config.String('ARTIST_USERNAME'),
        ARTIST_PASSWORD: Config.Redacted('ARTIST_PASSWORD'),
      },
      assets: { runWorkerFirst: ['/api/*', '/mcp', '/llms.txt'] },
    })

    return { url: site.url.as<string>() }
  }),
)
