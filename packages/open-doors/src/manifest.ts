// GET /.well-known/audetic.json: what a site is and where its Open Doors are.
//
// Changes are additive only. `v` names the newest contract version the site
// speaks; readers ignore fields they don't know and treat missing optional
// fields as absent, so old sites and new readers keep working together.

import { Schema } from 'effect'

import { SOFTWARE_NAME } from './paths'

export const MANIFEST_VERSION = 1

export const Neighbor = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
})
export type Neighbor = typeof Neighbor.Type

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
  neighbors: Schema.Array(Neighbor),
  // Whether any song shares takes beyond its primary (Takes v0.5 and later).
  evolution: Schema.Boolean,
  software: Software,
})
export type Manifest = typeof Manifest.Type

export const decodeManifest = Schema.decodeUnknownSync(Manifest)

// Whether the manifest comes from Audetic Takes rather than some other
// software that happens to serve the same path.
export const isAudeticTakes = (manifest: Manifest): boolean =>
  manifest.software.name === SOFTWARE_NAME
