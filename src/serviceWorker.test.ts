// @vitest-environment node
// public/sw.js, run as it ships against a stand-in service worker scope.

import { describe, expect, it } from 'vitest'

import script from '../public/sw.js?raw'

const ORIGIN = 'https://wrens.example'

const startWorker = () => {
  const stored = new Map<string, Response>()
  const cache = {
    put: async (key: string, response: Response) => {
      stored.set(key, response)
    },
  }
  const caches = {
    open: async () => cache,
    match: async (key: string) => stored.get(key)?.clone(),
  }
  const listeners = new Map<string, (event: unknown) => void>()
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
  }
  let network: () => Promise<Response> = async () => Response.error()
  // oxlint-disable-next-line typescript/no-implied-eval -- runs the shipped script
  new Function('self', 'caches', 'fetch', script)(self, caches, () => network())
  // Opens a page; `answer` is what the network says, or null when offline.
  return async (path: string, answer: Response | null): Promise<string> => {
    network = async () => {
      if (answer === null) {
        throw new TypeError('offline')
      }
      return answer
    }
    let response: Promise<Response> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}${path}` },
      respondWith: (answered: Promise<Response>) => {
        response = answered
      },
    })
    const text = await (await response)?.text()
    await new Promise(resolve => setTimeout(resolve, 0))
    return text ?? ''
  }
}

const page = (body: string, contentType: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': contentType } })

describe('opening the app offline', () => {
  it('shows the app, even after the podcast feed or an error page was opened', async () => {
    const open = startWorker()
    await open('/', page('the app', 'text/html; charset=utf-8'))
    expect(await open('/feed.xml', page('<rss/>', 'application/rss+xml'))).toBe(
      '<rss/>',
    )
    await open('/', page('error 1101', 'text/html', 500))
    expect(await open('/', null)).toBe('the app')
  })

  it('shows the newest app page seen', async () => {
    const open = startWorker()
    await open('/', page('old app', 'text/html'))
    await open('/library', page('new app', 'text/html'))
    expect(await open('/', null)).toBe('new app')
  })
})
