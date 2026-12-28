// GET /.well-known/audetic.json: what a site is and where its Open Doors are.
//
// Changes are additive only. `v` names the newest contract version the site
// speaks; readers ignore fields they don't know and treat missing optional
// fields as absent, so old sites and new readers keep working together.

import { Schema } from 'effect'

import { Neighbor } from './neighbors'
import { SOFTWARE_NAME } from './paths'

export const MANIFEST_VERSION = 1

export const Software = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
})
export type Software = typeof Software.Type

export const Manifest = Schema.Struct({
  v: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  name: Schema.String,
  tagline: Schema.String,
  // The site's origin, such as https://wrens.example.
  url: Schema.String,
  // Absolute URLs.
  catalog: Schema.String,
  feed: Schema.String,
  // Other Audetic sites the artist links to, in the artist's order (Takes
  // v0.5 and later; always empty before). See ./neighbors.ts.
  neighbors: Schema.Array(Neighbor),
  // Whether any released song shares takes beyond its primary in its
  // Evolution (Takes v0.5 and later; always false before). The catalog's
  // Playable tracks then carry `evolution`.
  evolution: Schema.Boolean,
  software: Software,
})
export type Manifest = typeof Manifest.Type

export const decodeManifest = Schema.decodeUnknownSync(Manifest)

// Whether the manifest comes from Audetic Takes rather than some other
// software that happens to serve the same path.
export const isAudeticTakes = (manifest: Manifest): boolean =>
  manifest.software.name === SOFTWARE_NAME
