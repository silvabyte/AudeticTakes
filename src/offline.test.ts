// The whole app, run as it ships, on a pretend device: real init, update, view,
// commands, subscriptions and storage code. Only the browser's edges are
// stand-ins (the network, the microphone, IndexedDB and the clock). Closing and
// opening the app keeps what the device stores and nothing else.

import { Runtime } from 'foldkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  Message,
  Model,
  init,
  managedResources,
  subscriptions,
  update,
  view,
} from './main'

const DAY_MS = 24 * 60 * 60 * 1000
const USERNAME = 'the-wrens'
const PASSWORD = 'correct horse'

// THE SITE

type Signal = 'Online' | 'Offline' | 'Hanging' | 'SiteDown'

const startSite = () => {
  // `cookie` is the browser's side of the session, `session` the server's.
  const state: { signal: Signal; cookie: boolean; session: boolean } = {
    signal: 'Online',
    cookie: false,
    session: false,
  }

  const json = (body: unknown, status = 200) => Response.json(body, { status })

  const answer = (method: string, pathname: string): Response => {
    const isSignedIn = state.cookie && state.session
    if (pathname === '/api/session') {
      if (method === 'POST') {
        state.cookie = true
        state.session = true
        return json({ _tag: 'Artist', username: USERNAME })
      }
      if (method === 'DELETE') {
        state.cookie = false
        state.session = false
        return new Response(null, { status: 204 })
      }
      return json(
        isSignedIn
          ? { _tag: 'Artist', username: USERNAME }
          : { _tag: 'Visitor' },
      )
    }
    return json({ error: 'Not part of this test' }, 404)
  }

  const fetch = async (
    input: string | URL | Request,
    options?: RequestInit,
  ): Promise<Response> => {
    const request = new Request(input, options)
    if (state.signal === 'Offline') {
      throw new TypeError('Failed to fetch')
    }
    if (state.signal === 'Hanging') {
      return new Promise(() => {})
    }
    if (state.signal === 'SiteDown') {
      return new Response('error 1101', { status: 500 })
    }
    return answer(request.method, new URL(request.url).pathname)
  }

  return { state, fetch }
}

// THE DEVICE

const fakeIndexedDb = () => {
  const takes = new Map<string, unknown>()
  const later = (run: () => void) => void Promise.resolve().then(run)
  const store = {
    put: (take: { id: string }) => ({ result: void takes.set(take.id, take) }),
    delete: (id: string) => ({ result: void takes.delete(id) }),
    getAll: () => ({ result: [...takes.values()] }),
  }
  const open = () => {
    const request = {
      onsuccess: () => {},
      result: {
        close: () => {},
        transaction: () => {
          const transaction = { oncomplete: () => {}, objectStore: () => store }
          later(() => transaction.oncomplete())
          return transaction
        },
      },
    }
    later(() => request.onsuccess())
    return request
  }
  return { open }
}

class FakeRecorder extends EventTarget {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/webm'
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.dispatchEvent(new Event('stop'))
  }
}

class FakeAudioContext {
  createAnalyser = () => ({
    fftSize: 0,
    getByteTimeDomainData: (samples: Uint8Array) => samples.fill(128),
  })
  createMediaStreamSource = () => ({ connect: () => {} })
  close = async () => {}
}

let site: ReturnType<typeof startSite>
let closeApp: () => Promise<void>

// NOTE: Foldkit waits up to half a second for its Vite plugin before it starts,
// which only answers on a dev server.
const BOOT_MS = 1_000

const settle = (ms = 200) => vi.advanceTimersByTimeAsync(ms)

const openApp = async (path = '/') => {
  await closeApp()
  window.history.replaceState(null, '', path)
  const container = document.createElement('div')
  container.id = 'root'
  document.body.replaceChildren(container)
  const handle = Runtime.embed(
    Runtime.makeApplication({
      Model,
      init,
      update,
      view,
      subscriptions,
      managedResources,
      container,
      routing: {
        onUrlRequest: request => Message.ClickedLink({ request }),
        onUrlChange: url => Message.ChangedUrl({ url }),
      },
      devTools: false,
    }),
  )
  closeApp = async () => {
    const closed = handle.disposeAsync()
    await settle()
    await closed
  }
  await settle(BOOT_MS)
}

const regainSignal = async () => {
  site.state.signal = 'Online'
  window.dispatchEvent(new Event('online'))
  await settle()
}

// WHAT THE PERSON SEES AND DOES

const screenText = () => document.body.textContent ?? ''

const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    element =>
      element.getAttribute('aria-label') === label ||
      element.textContent === label,
  )

const press = async (label: string) => {
  const found = button(label)
  if (found === undefined) {
    throw new Error(`No "${label}" button on: ${screenText()}`)
  }
  found.click()
  await settle()
}

const type = (id: string, value: string) => {
  const field = document.getElementById(id)
  if (!(field instanceof HTMLInputElement)) {
    throw new Error(`No #${id} field on: ${screenText()}`)
  }
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

const signIn = async () => {
  await openApp('/signin')
  type('signin-username', USERNAME)
  type('signin-password', PASSWORD)
  await settle()
  await press('Sign in')
}

const COUNT_IN_MS = 4_000

const startRecording = async () => {
  await press('Record')
  await settle(COUNT_IN_MS)
}

const hasRecorder = () => button('Record') !== undefined
const isSignedOut = () =>
  !hasRecorder() && document.querySelector('a[href="/signin"]') !== null

beforeEach(() => {
  vi.useFakeTimers()
  site = startSite()
  closeApp = async () => {}
  window.localStorage.clear()
  vi.stubGlobal('fetch', site.fetch)
  vi.stubGlobal('indexedDB', fakeIndexedDb())
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('navigator', {
    userAgent: 'test',
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
  })
})

afterEach(async () => {
  await closeApp()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('opening the app with no signal', () => {
  it('gives an artist who signed in here the recorder, and keeps the take', async () => {
    await signIn()
    site.state.signal = 'Offline'

    await openApp()
    await startRecording()
    await press('Stop and keep this take')
    expect(button('Discard this take')).toBeDefined()

    await openApp()
    expect(hasRecorder()).toBe(true)
    expect(screenText()).toContain('1 unsaved on this device')
  })

  it.each<Signal>(['Hanging', 'SiteDown'])(
    'gives them the recorder when the network is %s',
    async signal => {
      await signIn()
      site.state.signal = signal
      await openApp()
      await settle(5_000)
      expect(hasRecorder()).toBe(true)
    },
  )

  it('opens the recorder from a link to it, not the sign-in page', async () => {
    await signIn()
    site.state.signal = 'Offline'
    await openApp('/capture')
    expect(hasRecorder()).toBe(true)
  })

  it('shows the public page on a device nobody signed in on', async () => {
    await openApp()
    site.state.signal = 'Offline'
    await openApp()
    expect(isSignedOut()).toBe(true)
  })

  it('stops remembering the artist once their session must have expired', async () => {
    await signIn()
    site.state.signal = 'Offline'
    vi.setSystemTime(Date.now() + 29 * DAY_MS)
    await openApp()
    expect(hasRecorder()).toBe(true)

    vi.setSystemTime(Date.now() + 2 * DAY_MS)
    await openApp()
    expect(isSignedOut()).toBe(true)
  })

  it('keeps nothing on the device that could sign anyone in', async () => {
    await signIn()
    const stored = JSON.stringify({ ...window.localStorage })
    expect(stored).not.toContain(PASSWORD)
    expect(stored).not.toContain(USERNAME)

    // The memory alone, without the session cookie, opens nothing once online.
    site.state.cookie = false
    await openApp()
    expect(isSignedOut()).toBe(true)
  })
})

describe('signing out', () => {
  it('forgets the artist, so the recorder stays shut offline', async () => {
    await signIn()
    await press('Sign out')
    site.state.signal = 'Offline'
    await openApp()
    expect(isSignedOut()).toBe(true)
  })

  it('counts at once with no signal, and ends the session when it returns', async () => {
    await signIn()
    site.state.signal = 'Offline'
    await openApp()
    await press('Sign out')
    expect(isSignedOut()).toBe(true)

    await openApp()
    expect(isSignedOut()).toBe(true)

    await regainSignal()
    expect(site.state.session).toBe(false)
    expect(isSignedOut()).toBe(true)
    await openApp()
    expect(isSignedOut()).toBe(true)
  })

  it('ends the session on the next visit if the app was closed first', async () => {
    await signIn()
    site.state.signal = 'Offline'
    await press('Sign out')
    await closeApp()
    site.state.signal = 'Online'
    await openApp()
    expect(isSignedOut()).toBe(true)
    expect(site.state.session).toBe(false)
  })
})

describe('when the signal returns', () => {
  it('asks a revoked artist to sign in, forgets them, and still has their take', async () => {
    await signIn()
    site.state.signal = 'Offline'
    await openApp()
    await startRecording()
    await press('Stop and keep this take')

    site.state.session = false
    await regainSignal()
    expect(window.location.pathname).toBe('/signin')
    expect(screenText()).toContain('Your sign-in ended')
    expect(button('Discard this take')).toBeUndefined()

    site.state.signal = 'Offline'
    await openApp()
    expect(isSignedOut()).toBe(true)

    site.state.signal = 'Online'
    await signIn()
    expect(screenText()).toContain('1 unsaved on this device')
  })

  it('never cuts off a take that is rolling, even for a revoked session', async () => {
    await signIn()
    site.state.signal = 'Offline'
    await openApp()
    await startRecording()

    site.state.session = false
    await regainSignal()
    await press('Stop and keep this take')
    expect(button('Discard this take')).toBeDefined()

    // No browser event this time: the slow retry notices.
    await settle(31_000)
    expect(window.location.pathname).toBe('/signin')
  })

  it('carries on recording when the session is still good', async () => {
    await signIn()
    site.state.signal = 'Offline'
    await openApp()
    await startRecording()
    await regainSignal()
    await settle(31_000)
    expect(button('Stop and keep this take')).toBeDefined()
  })

  it('opens the recorder for a signed-in artist this device had no memory of', async () => {
    await signIn()
    window.localStorage.clear()
    site.state.signal = 'Offline'
    await openApp()
    expect(isSignedOut()).toBe(true)
    await regainSignal()
    expect(hasRecorder()).toBe(true)
  })
})
