// @vitest-environment node
// public/sw.js, run as it ships against a stand-in service worker scope.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import script from '../public/sw.js?raw'

const ORIGIN = 'https://wrens.example'

type Network = (path: string) => Promise<Response>

const offline: Network = async () => {
  throw new TypeError('offline')
}
const hanging: Network = () => new Promise(() => {})

const body = (text: string, contentType: string, status = 200) =>
  new Response(text, { status, headers: { 'content-type': contentType } })

const html = (text: string, status = 200) =>
  body(text, 'text/html; charset=utf-8', status)

// A release of the app, as the site serves it: a page that names its hashed
// script, and that page again for any path that doesn't exist.
const appPage = (release: string) =>
  `<title>${release}</title><script src="/assets/${release}.js"></script>`

const site =
  (release: string, pages: Record<string, () => Response> = {}): Network =>
  async path => {
    const page = pages[path]
    if (page !== undefined) {
      return page()
    }
    if (path === `/assets/${release}.js`) {
      return body(`script of ${release}`, 'text/javascript')
    }
    return path.startsWith('/icons/') || path === '/manifest.webmanifest'
      ? body(path, 'application/octet-stream')
      : html(appPage(release))
  }

const pathOf = (target: string | { url: string }) =>
  new URL(typeof target === 'string' ? target : target.url, ORIGIN).pathname

const startWorker = () => {
  let network: Network = offline
  const fetch = (target: string | { url: string }) => network(pathOf(target))

  const stored = new Map<string, Response>()
  const match = async (target: string | { url: string }) =>
    stored.get(pathOf(target))?.clone()
  const put = async (target: string | { url: string }, response: Response) => {
    stored.set(pathOf(target), response)
  }
  const cache = {
    match,
    put,
    addAll: async (paths: ReadonlyArray<string>) => {
      for (const path of paths) {
        await put(path, await fetch(path))
      }
    },
  }
  const caches = { open: async () => cache, match, keys: async () => [] }

  const listeners = new Map<string, (event: unknown) => void>()
  const self = {
    location: { origin: ORIGIN },
    skipWaiting: () => {},
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
  }
  // oxlint-disable-next-line typescript/no-implied-eval -- runs the shipped script
  new Function('self', 'caches', 'fetch', script)(self, caches, fetch)

  // Sends the worker an event and answers with what it responded, if anything.
  // The work it asked to finish first carries on behind, as in a browser.
  const send = async (type: string, details: object) => {
    const work: Array<Promise<unknown>> = []
    let response: Promise<Response> | undefined
    listeners.get(type)?.({
      ...details,
      waitUntil: (promise: Promise<unknown>) => void work.push(promise),
      respondWith: (answered: Promise<Response>) => {
        response = answered
      },
    })
    const answered = await response
    return { text: (await answered?.text()) ?? '', work }
  }

  const request = async (path: string, mode: string) => {
    const { text } = await send('fetch', {
      request: { method: 'GET', mode, url: `${ORIGIN}${path}` },
    })
    // Lets the worker finish storing what it fetched.
    await vi.advanceTimersByTimeAsync(0)
    return text
  }

  return {
    on: (next: Network) => {
      network = next
    },
    install: async () => {
      const { work } = await send('install', {})
      await Promise.all(work)
    },
    open: (path: string) => request(path, 'navigate'),
    load: (path: string) => request(path, 'cors'),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('opening the app offline', () => {
  it('works after a single visit: the page and its script are both kept', async () => {
    const worker = startWorker()
    worker.on(site('v1'))
    // The first visit loads the page before the worker is there to see it.
    await worker.install()

    worker.on(offline)
    expect(await worker.open('/')).toBe(appPage('v1'))
    expect(await worker.load('/assets/v1.js')).toBe('script of v1')
  })

  it('shows the app, even after the podcast feed or an error page was opened', async () => {
    const worker = startWorker()
    worker.on(
      site('v1', { '/feed.xml': () => body('<rss/>', 'application/rss+xml') }),
    )
    await worker.open('/')
    expect(await worker.open('/feed.xml')).toBe('<rss/>')
    worker.on(async () => html('error 1101', 500))
    await worker.open('/')

    worker.on(offline)
    expect(await worker.open('/')).toBe(appPage('v1'))
  })

  it('opens the newest release seen, script and all', async () => {
    const worker = startWorker()
    worker.on(site('v1'))
    await worker.open('/')
    worker.on(site('v2'))
    await worker.open('/songs')

    worker.on(offline)
    expect(await worker.open('/')).toBe(appPage('v2'))
    expect(await worker.load('/assets/v2.js')).toBe('script of v2')
  })

  it('keeps the last whole release when the signal drops partway into a new one', async () => {
    const worker = startWorker()
    worker.on(site('v1'))
    await worker.install()
    worker.on(path =>
      path.startsWith('/assets/') ? offline(path) : site('v2')(path),
    )
    expect(await worker.open('/')).toBe(appPage('v2'))

    worker.on(offline)
    expect(await worker.open('/')).toBe(appPage('v1'))
    expect(await worker.load('/assets/v1.js')).toBe('script of v1')
  })

  it('never keeps a page that was sent in place of a missing script', async () => {
    const worker = startWorker()
    worker.on(site('v1'))
    // A tab from an older release asks for a script the site no longer has.
    await worker.load('/assets/v2.js')

    worker.on(site('v2'))
    expect(await worker.load('/assets/v2.js')).toBe('script of v2')
  })
})

describe('opening the app on a signal too weak to answer', () => {
  it('opens the kept app rather than waiting', async () => {
    const worker = startWorker()
    worker.on(site('v1'))
    await worker.install()

    worker.on(hanging)
    const opened = worker.open('/')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await opened).toBe(appPage('v1'))
  })
})
