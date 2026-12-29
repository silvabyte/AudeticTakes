// @vitest-environment node
// Neighbors end to end, through the real Worker handler: adding a site reads
// its Open Doors manifest (outbound fetch stubbed here), and the list is
// published in this site's manifest and catalog, in the artist's order.

import { Schema } from 'effect'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import {
  type Manifest,
  decodeCatalog,
  decodeManifest,
} from '@audetic/open-doors'

import { MAX_NEIGHBORS, Neighbor } from '../shared/domain'
import * as Studio from './studio'
import { SITE_ORIGIN, polyfillTimingSafeEqual, testSite } from './testWorker'

type Site = ReturnType<typeof testSite>

const manifestOf = (
  origin: string,
  name: string,
  neighbors: ReadonlyArray<string> = [],
): Manifest => ({
  v: 1,
  name,
  tagline: '',
  url: origin,
  catalog: `${origin}/api/catalog`,
  feed: `${origin}/feed.xml`,
  neighbors: neighbors.map(neighbor => ({ origin: neighbor, name: 'x' })),
  evolution: false,
  software: { name: 'audetic-takes', version: '0.5.0' },
})

// What each remote site answers for its manifest. A function value lets a
// test answer differently, or redirect.
type Answer = Manifest | (() => Response)
let remote: Record<string, Answer>
let fetched: Array<string>

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const redirectTo = (location: string, status = 302): Response =>
  new Response(null, { status, headers: { location } })

let site: Site
let artistCookie: string

beforeAll(polyfillTimingSafeEqual)

beforeEach(async () => {
  remote = {
    'https://mara.band': manifestOf('https://mara.band', 'Mara', [SITE_ORIGIN]),
    'https://lowtide.workers.dev': manifestOf(
      'https://lowtide.workers.dev',
      'Low Tide',
    ),
    'https://kelp.example': manifestOf('https://kelp.example', 'Kelp'),
  }
  fetched = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input)
    fetched.push(url.href)
    const answer = remote[url.origin]
    if (answer === undefined) {
      throw new TypeError('fetch failed')
    }
    if (typeof answer === 'function') {
      return answer()
    }
    return url.pathname === '/.well-known/audetic.json'
      ? jsonResponse(answer)
      : new Response('Not found', { status: 404 })
  })
  site = testSite()
  artistCookie = await site.signInAsArtist()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const api = (
  path: string,
  method: string,
  body?: unknown,
  cookie = artistCookie,
) =>
  site.fetchPath(`/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie === '' ? {} : { cookie }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

const add = (url: string) => api('/neighbors', 'POST', { url })

const decodeNeighbors = Schema.decodeUnknownSync(Schema.Array(Neighbor))

const origins = async () =>
  decodeNeighbors(await (await api('/neighbors', 'GET')).json()).map(
    neighbor => neighbor.origin,
  )

describe('adding a neighbor', () => {
  it('reads its manifest for its name and whether it lists this site', async () => {
    const response = await add('  Mara.Band/listen/some-song ')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      origin: 'https://mara.band',
      name: 'Mara',
      listsBack: true,
      maybeVerifiedAt: expect.any(Number),
    })
    expect(fetched).toEqual(['https://mara.band/.well-known/audetic.json'])

    const lowTide = await add('https://lowtide.workers.dev')
    expect(await lowTide.json()).toMatchObject({ listsBack: false })
    expect(await origins()).toEqual([
      'https://mara.band',
      'https://lowtide.workers.dev',
    ])
  })

  it('keeps the address a site redirected to', async () => {
    remote['https://old.example'] = () =>
      redirectTo('https://kelp.example/.well-known/audetic.json')
    const response = await add('old.example')
    expect(await response.json()).toMatchObject({
      origin: 'https://kelp.example',
      name: 'Kelp',
    })
  })

  it.each([
    ['nothing', '   ', 422],
    ['something that is not a web address', 'ftp://mara.band', 422],
    ['this very site', SITE_ORIGIN, 422],
    ['a site that is not Audetic', 'https://example.org', 422],
  ])('refuses %s', async (_, url, status) => {
    remote['https://example.org'] = () =>
      new Response('<html>', { status: 404 })
    const response = await add(url)
    expect(response.status).toBe(status)
    expect(await origins()).toEqual([])
  })

  it('refuses a site that answers with something other than a manifest', async () => {
    remote['https://junk.example'] = () => jsonResponse({ hello: 'world' })
    const response = await add('junk.example')
    expect(response.status).toBe(422)
    expect(JSON.stringify(await response.json())).toContain(
      'isn’t an Audetic site',
    )
  })

  it('refuses a site that cannot be reached', async () => {
    const response = await add('gone.example')
    expect(response.status).toBe(422)
    expect(JSON.stringify(await response.json())).toContain('Couldn’t reach')
  })

  it('refuses a site that is already a neighbor, however it is written', async () => {
    await add('mara.band')
    const again = await add('https://MARA.band/')
    expect(again.status).toBe(409)
    expect(fetched).toHaveLength(1)
  })

  it('refuses a site that redirects to one that is already a neighbor', async () => {
    await add('kelp.example')
    remote['https://old.example'] = () =>
      redirectTo('https://kelp.example/.well-known/audetic.json')
    expect((await add('old.example')).status).toBe(409)
  })

  it('follows a short chain of redirects, but not a long one or a loop', async () => {
    // Three hops, the most it follows: a → b → b/moved (relative) → kelp.
    remote['https://a.example'] = () =>
      redirectTo('https://b.example/.well-known/audetic.json', 301)
    remote['https://b.example'] = () =>
      fetched.at(-1) === 'https://b.example/moved'
        ? redirectTo('https://kelp.example/.well-known/audetic.json', 307)
        : redirectTo('/moved', 308)
    expect(await (await add('a.example')).json()).toMatchObject({
      origin: 'https://kelp.example',
    })

    remote['https://loop.example'] = () =>
      redirectTo('https://loop.example/.well-known/audetic.json')
    fetched = []
    const loop = await add('loop.example')
    expect(loop.status).toBe(422)
    expect(fetched).toHaveLength(4)
  })

  it('refuses a redirect to anything but a web address', async () => {
    remote['https://odd.example'] = () => redirectTo('file:///etc/passwd')
    expect((await add('odd.example')).status).toBe(422)
  })

  it('refuses a site that redirects to this very site', async () => {
    remote['https://alias.example'] = () =>
      redirectTo(`${SITE_ORIGIN}/.well-known/audetic.json`)
    remote[SITE_ORIGIN] = manifestOf(SITE_ORIGIN, 'The Wrens')
    expect((await add('alias.example')).status).toBe(422)
    expect(await origins()).toEqual([])
  })

  it('keeps a neighbor’s name to one short, plain line', async () => {
    remote['https://loud.example'] = {
      ...manifestOf('https://loud.example', ''),
      name: `  Loud\u202E\u0000 ${'!'.repeat(500)}\n`,
    }
    const neighbor = Schema.decodeUnknownSync(Neighbor)(
      await (await add('loud.example')).json(),
    )
    expect(neighbor.name.startsWith('Loud !!!')).toBe(true)
    expect([...neighbor.name]).toHaveLength(100)
    expect(neighbor.name).not.toMatch(/[\u0000-\u001f\u202e]/)

    remote['https://blank.example'] = {
      ...manifestOf('https://blank.example', ''),
      name: '\u0000 \u2066',
    }
    expect(await (await add('blank.example')).json()).toMatchObject({
      name: 'https://blank.example',
    })
  })

  it('adds a site once when it is added twice at the same time', async () => {
    const statuses = await Promise.all([
      add('mara.band'),
      add('mara.band'),
    ]).then(responses => responses.map(response => response.status).sort())
    expect(statuses).toEqual([200, 409])
    expect(await origins()).toEqual(['https://mara.band'])
  })

  it(`stops at ${MAX_NEIGHBORS}`, async () => {
    for (const index of Array.from({ length: MAX_NEIGHBORS }, (_, i) => i)) {
      await site.exec(
        `INSERT INTO neighbors (origin, name, position, added_at) VALUES (?, 'n', ?, 0)`,
        `https://n${index}.example`,
        index + 1,
      )
    }
    expect((await add('mara.band')).status).toBe(422)
  })

  it('is something only the artist can do', async () => {
    expect(
      (await api('/neighbors', 'POST', { url: 'mara.band' }, '')).status,
    ).toBe(401)
    expect((await api('/neighbors', 'GET', undefined, '')).status).toBe(401)
    const fan = await site.joinAsFan()
    expect(
      (await api('/neighbors', 'POST', { url: 'mara.band' }, fan)).status,
    ).toBe(403)
    expect(fetched).toEqual([])
  })
})

describe('publishing neighbors', () => {
  beforeEach(async () => {
    await add('mara.band')
    await add('lowtide.workers.dev')
  })

  it('lists them in the manifest and the catalog, in order', async () => {
    const manifest = decodeManifest(
      await (await site.fetchPath('/.well-known/audetic.json')).json(),
    )
    expect(manifest.neighbors).toEqual([
      { origin: 'https://mara.band', name: 'Mara' },
      { origin: 'https://lowtide.workers.dev', name: 'Low Tide' },
    ])
    const catalog = decodeCatalog(
      await (await site.fetchPath('/api/catalog')).json(),
    )
    expect(catalog.neighbors).toEqual(manifest.neighbors)
  })

  it('shows nothing private about them', async () => {
    const text = await (
      await site.fetchPath('/.well-known/audetic.json')
    ).text()
    expect(text).not.toContain('listsBack')
    expect(text).not.toContain('verifiedAt')
  })
})

describe('arranging neighbors', () => {
  beforeEach(async () => {
    await add('mara.band')
    await add('lowtide.workers.dev')
    await add('kelp.example')
  })

  it('puts them in the order given', async () => {
    const response = await api('/neighbors/order', 'PUT', {
      origins: [
        'https://kelp.example',
        'mara.band',
        'https://lowtide.workers.dev',
      ],
    })
    expect(response.status).toBe(200)
    expect(await origins()).toEqual([
      'https://kelp.example',
      'https://mara.band',
      'https://lowtide.workers.dev',
    ])
  })

  it.each([
    ['leaves one out', ['https://kelp.example', 'https://mara.band']],
    [
      'names one twice',
      ['https://kelp.example', 'https://kelp.example', 'https://mara.band'],
    ],
    [
      'names a stranger',
      ['https://kelp.example', 'https://mara.band', 'https://stranger.example'],
    ],
  ])('refuses an order that %s', async (_, order) => {
    expect(
      (await api('/neighbors/order', 'PUT', { origins: order })).status,
    ).toBe(422)
    expect(await origins()).toEqual([
      'https://mara.band',
      'https://lowtide.workers.dev',
      'https://kelp.example',
    ])
  })

  it('removes one, and says when there is none to remove', async () => {
    const removed = await api(
      `/neighbors?origin=${encodeURIComponent('https://lowtide.workers.dev')}`,
      'DELETE',
    )
    expect(removed.status).toBeLessThan(300)
    expect(await origins()).toEqual([
      'https://mara.band',
      'https://kelp.example',
    ])
    const missing = await api('/neighbors?origin=nobody.example', 'DELETE')
    expect(missing.status).toBe(404)
  })

  it('adds a new one at the end after a removal', async () => {
    await api('/neighbors?origin=mara.band', 'DELETE')
    await add('mara.band')
    expect(await origins()).toEqual([
      'https://lowtide.workers.dev',
      'https://kelp.example',
      'https://mara.band',
    ])
  })
})

describe('checking neighbors', () => {
  it('picks up new names and lists-back, and keeps what it had for a site that is down', async () => {
    await add('mara.band')
    await add('lowtide.workers.dev')
    remote['https://mara.band'] = manifestOf('https://mara.band', 'Mara (duo)')
    remote['https://lowtide.workers.dev'] = () =>
      new Response('', { status: 503 })

    const response = await api('/neighbors/check', 'POST')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject([
      { origin: 'https://mara.band', name: 'Mara (duo)', listsBack: false },
      {
        origin: 'https://lowtide.workers.dev',
        name: 'Low Tide',
        listsBack: false,
      },
    ])
  })

  it('reads a manifest of any size only up to a limit', async () => {
    remote['https://huge.example'] = () =>
      jsonResponse({
        ...manifestOf('https://huge.example', 'Huge'),
        padding: 'x'.repeat(70 * 1024),
      })
    const result = await site
      .run(Studio.readManifest('https://huge.example'))
      .then(
        () => 'read',
        () => 'refused',
      )
    expect(result).toBe('refused')
  })

  it('stops reading a manifest that never ends', async () => {
    const pulled = { bytes: 0 }
    remote['https://endless.example'] = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: controller => {
            pulled.bytes += 16 * 1024
            controller.enqueue(new Uint8Array(16 * 1024).fill(32))
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      )
    const result = await site
      .run(Studio.readManifest('https://endless.example'))
      .then(
        () => 'read',
        () => 'refused',
      )
    expect(result).toBe('refused')
    expect(pulled.bytes).toBeLessThan(256 * 1024)
  })

  it('caps the names it picks up on a check too', async () => {
    await add('mara.band')
    remote['https://mara.band'] = {
      ...manifestOf('https://mara.band', ''),
      name: 'M'.repeat(5000),
    }
    await api('/neighbors/check', 'POST')
    const manifest = decodeManifest(
      await (await site.fetchPath('/.well-known/audetic.json')).json(),
    )
    expect(manifest.neighbors[0]?.name).toHaveLength(100)
  })
})

describe('with the artist’s own domain (SITE_DOMAIN)', () => {
  const DOMAIN_ORIGIN = 'https://wrens.band'

  // NOTE: Requests still come in on SITE_ORIGIN, the way Setup is often
  // opened from the workers.dev address after a domain is attached.
  beforeEach(async () => {
    site = testSite({ SITE_DOMAIN: 'wrens.band' })
    artistCookie = await site.signInAsArtist()
  })

  it('counts a neighbor that lists the domain as listing this site', async () => {
    remote['https://kelp.example'] = manifestOf(
      'https://kelp.example',
      'Kelp',
      [DOMAIN_ORIGIN],
    )
    expect(await (await add('kelp.example')).json()).toMatchObject({
      listsBack: true,
    })
    expect(await (await add('mara.band')).json()).toMatchObject({
      listsBack: true,
    })
    expect(await (await add('lowtide.workers.dev')).json()).toMatchObject({
      listsBack: false,
    })
  })

  it('refuses the domain and the address in use as this site', async () => {
    for (const own of [
      'wrens.band',
      'https://WRENS.band/listen/x',
      SITE_ORIGIN,
    ]) {
      const response = await add(own)
      expect(response.status).toBe(422)
      expect(await response.text()).toContain('your own site')
    }
    expect(fetched).toEqual([])
  })

  it('publishes the domain as this site’s address', async () => {
    const manifest = decodeManifest(
      await (await site.fetchPath('/.well-known/audetic.json')).json(),
    )
    expect(manifest.url).toBe(DOMAIN_ORIGIN)
    expect(manifest.catalog).toBe(`${DOMAIN_ORIGIN}/api/catalog`)
    expect(manifest.feed).toBe(`${DOMAIN_ORIGIN}/feed.xml`)
    const catalog = await (await site.fetchPath('/api/catalog')).json()
    expect(catalog).toHaveProperty(
      'maybeCollectUrl',
      `https://tapes.audetic.link/c?site=${encodeURIComponent(DOMAIN_ORIGIN)}`,
    )
    const feed = await (await site.fetchPath('/feed.xml')).text()
    expect(feed).toContain(`<link>${DOMAIN_ORIGIN}/</link>`)
    expect(feed).not.toContain(SITE_ORIGIN)
  })

  it('refuses this site pasted by another of its addresses', async () => {
    // NOTE: Setup open on the domain itself; the workers.dev address serves
    // this very site, whose manifest names the domain.
    site = testSite({ SITE_DOMAIN: new URL(SITE_ORIGIN).hostname })
    artistCookie = await site.signInAsArtist()
    remote['https://wrens.workers.dev'] = manifestOf(SITE_ORIGIN, 'The Wrens')
    const response = await add('wrens.workers.dev')
    expect(response.status).toBe(422)
    expect(await response.text()).toContain('your own site')
    expect(await origins()).toEqual([])
  })

  it('sends Open Doors reads on www to the bare domain', async () => {
    const response = await site.send(
      'https://www.wrens.band/.well-known/audetic.json',
    )
    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe(
      `${DOMAIN_ORIGIN}/.well-known/audetic.json`,
    )
  })
})
