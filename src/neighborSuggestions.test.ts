// @vitest-environment node
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type Manifest } from '@audetic/open-doors'

import { exploreFrom } from './neighborSuggestions'
import { MAX_SUGGESTIONS } from './shared/neighborSuggestions'

const SELF = 'https://wrens.workers.dev'
const DOMAIN = 'https://wrens.band'

const manifestOf = (
  url: string,
  name: string,
  neighbors: ReadonlyArray<string>,
): Manifest => ({
  v: 1,
  name,
  tagline: '',
  url,
  catalog: `${url}/api/catalog`,
  feed: `${url}/feed.xml`,
  neighbors: neighbors.map(origin => ({ origin, name: `${origin} as listed` })),
  evolution: false,
  software: { name: 'audetic-takes', version: '0.5.0' },
})

// What each site answers for its manifest: a manifest, or an HTTP status.
let sites: Record<string, Manifest | number>
let fetched: Array<string>

beforeEach(() => {
  fetched = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input)
    fetched.push(url.href)
    const answer = sites[url.origin]
    if (answer === undefined) {
      throw new TypeError('fetch failed')
    }
    return typeof answer === 'number'
      ? new Response('nope', { status: answer })
      : new Response(JSON.stringify(answer), {
          headers: { 'content-type': 'application/json' },
        })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const explore = () => Effect.runPromise(exploreFrom(SELF))

describe('exploring neighbors from the browser', () => {
  it('suggests who the neighbors list, most-listed first, with who lists them', async () => {
    sites = {
      // NOTE: This site publishes its own domain, which neighbors list.
      [SELF]: manifestOf(DOMAIN, 'The Wrens', [
        'https://mara.band',
        'https://lowtide.example',
      ]),
      'https://mara.band': manifestOf('https://mara.band', 'Mara', [
        DOMAIN,
        'https://kelp.example',
        'https://gulls.example',
      ]),
      'https://lowtide.example': manifestOf(
        'https://lowtide.example',
        'Low Tide',
        ['https://gulls.example', 'https://mara.band', SELF],
      ),
    }
    const { suggestions, unreachableCount } = await explore()
    expect(suggestions).toEqual([
      {
        origin: 'https://gulls.example',
        name: 'https://gulls.example as listed',
        viaNames: ['Mara', 'Low Tide'],
      },
      {
        origin: 'https://kelp.example',
        name: 'https://kelp.example as listed',
        viaNames: ['Mara'],
      },
    ])
    expect(unreachableCount).toBe(0)
    // NOTE: The suggested sites themselves are never read.
    expect(fetched).not.toContain(
      'https://gulls.example/.well-known/audetic.json',
    )
  })

  it('counts neighbors that are down or not Audetic, and goes on', async () => {
    sites = {
      [SELF]: manifestOf(SELF, 'The Wrens', [
        'https://mara.band',
        'https://down.example',
        'https://blog.example',
      ]),
      'https://mara.band': manifestOf('https://mara.band', 'Mara', [
        'https://kelp.example',
      ]),
      'https://blog.example': 404,
    }
    const { suggestions, unreachableCount } = await explore()
    expect(suggestions.map(({ origin }) => origin)).toEqual([
      'https://kelp.example',
    ])
    expect(unreachableCount).toBe(2)
  })

  it(`suggests at most ${MAX_SUGGESTIONS}`, async () => {
    const many = Array.from(
      { length: MAX_SUGGESTIONS + 5 },
      (_, index) => `https://site-${index}.example`,
    )
    sites = {
      [SELF]: manifestOf(SELF, 'The Wrens', ['https://mara.band']),
      'https://mara.band': manifestOf('https://mara.band', 'Mara', many),
    }
    expect((await explore()).suggestions).toHaveLength(MAX_SUGGESTIONS)
  })

  it('suggests nothing when this site can’t be read', async () => {
    sites = {}
    expect(await explore()).toEqual({ suggestions: [], unreachableCount: 0 })
  })
})
