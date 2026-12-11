import { Context, Layer } from 'effect'

export interface WorkerEnv {
  readonly DB: D1Database
  readonly AUDIO: R2Bucket
  readonly ARTIST_USERNAME: string
  readonly ARTIST_PASSWORD: string
  readonly ARTIST_NAME: string
}

export class Env extends Context.Service<Env, WorkerEnv>()(
  'audetic-takes/worker/Env',
) {
  static readonly layer = (env: WorkerEnv) => Layer.succeed(Env, env)
}
