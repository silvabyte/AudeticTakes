// @vitest-environment node
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type Manifest } from '@audetic/open-doors'

import { exploreFrom } from './friendSuggestions'
import { MAX_SUGGESTIONS } from './shared/friendSuggestions'

const SELF = 'https://wrens.workers.dev'
const DOMAIN = 'https://wrens.band'

const manifestOf = (
  url: string,
  name: string,
  friends: ReadonlyArray<string>,
): Manifest => ({
  v: 1,
  name,
  tagline: '',
  url,
  catalog: `${url}/api/catalog`,
  feed: `${url}/feed.xml`,
  friends: friends.map(origin => ({ origin, name: `${origin} as listed` })),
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

describe('exploring friends from the browser', () => {
  it('suggests who the friends list, most-listed first, with who lists them', async () => {
    sites = {
      // NOTE: This site publishes its own domain, which friends list.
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

  it('walks the friends listed now, not the list the browser cached', async () => {
    // NOTE: Manifests are cacheable for an hour, so a plain fetch answers
    // with the first copy, as a browser's HTTP cache does.
    const network = globalThis.fetch
    const httpCache = new Map<string, string>()
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const cached = httpCache.get(url)
      if (cached !== undefined && (init?.cache ?? 'default') === 'default') {
        return new Response(cached)
      }
      const body = await (await network(url, init)).text()
      httpCache.set(url, body)
      return new Response(body)
    })
    sites = {
      [SELF]: manifestOf(SELF, 'The Wrens', []),
      'https://mara.band': manifestOf('https://mara.band', 'Mara', [
        'https://kelp.example',
      ]),
    }
    expect((await explore()).suggestions).toEqual([])

    sites[SELF] = manifestOf(SELF, 'The Wrens', ['https://mara.band'])
    expect((await explore()).suggestions).toMatchObject([
      { origin: 'https://kelp.example', viaNames: ['Mara'] },
    ])
  })

  it('counts friends that are down or not Audetic, and goes on', async () => {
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

  it('never suggests a private address on a live site, but does in local development', async () => {
    const LOCAL = 'http://localhost:1337'
    const listed = [
      'https://kelp.example',
      'http://192.168.1.20',
      'http://localhost:8787',
    ]
    sites = {
      [SELF]: manifestOf(SELF, 'The Wrens', ['https://mara.band']),
      [LOCAL]: manifestOf(LOCAL, 'The Wrens', ['https://mara.band']),
      'https://mara.band': manifestOf('https://mara.band', 'Mara', listed),
    }
    expect((await explore()).suggestions.map(({ origin }) => origin)).toEqual([
      'https://kelp.example',
    ])
    const local = await Effect.runPromise(exploreFrom(LOCAL))
    expect(local.suggestions.map(({ origin }) => origin)).toEqual(listed)
  })

  it('suggests nothing when this site can’t be read', async () => {
    sites = {}
    expect(await explore()).toEqual({ suggestions: [], unreachableCount: 0 })
  })
})
