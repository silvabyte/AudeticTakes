// Sample responses, as a Takes site sends them. Each repo that speaks the
// contract checks itself against these. Never edit a fixture an older site
// still matches; add a new one beside it.

import catalogBandPage from '../fixtures/catalog-band-page.json' with { type: 'json' }
import catalogV03 from '../fixtures/catalog-v0.3.json' with { type: 'json' }
import catalogV05 from '../fixtures/catalog-v0.5.json' with { type: 'json' }
import catalog from '../fixtures/catalog.json' with { type: 'json' }
import manifestV05 from '../fixtures/manifest-v0.5.json' with { type: 'json' }
import manifest from '../fixtures/manifest.json' with { type: 'json' }

export const fixtures: Readonly<Record<string, unknown>> = {
  // GET /.well-known/audetic.json from the first Takes release with Open
  // Doors (built as v0.4; v0.4.0 itself shipped without it).
  manifest,
  // GET /api/catalog from the same release: maybeReleasedAt and
  // maybeCollectUrl.
  catalog,
  // GET /api/catalog from Takes v0.3 and older: no maybeReleasedAt.
  catalogV03,
  // GET /api/catalog from Takes v0.4.0 and v0.4.1, which shipped the band
  // page before Open Doors: the profile's bio, links and photo, but no
  // maybeReleasedAt, and no manifest to find it by.
  catalogBandPage,
  // GET /.well-known/audetic.json from Takes v0.5: neighbors and evolution.
  manifestV05,
  // GET /api/catalog from Takes v0.5: Playable tracks carry their evolution,
  // the catalog its neighbors, and the profile the band page's fields.
  catalogV05,
}
