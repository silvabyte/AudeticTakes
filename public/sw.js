// Audetic Takes service worker: keeps the app shell available offline so a
// recording can always be captured. API and audio requests always go to the
// network; recordings that cannot upload wait in IndexedDB instead.
const CACHE = 'audetic-takes-shell-v2'
const EXTRAS = [
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
]

// How long a page may take to arrive before the kept app opens instead. One
// bar of signal can leave a request hanging for a minute.
const PAGE_PATIENCE_MS = 4000

const isHtml = response =>
  (response.headers.get('content-type') ?? '').includes('text/html')

// The site answers an asset it doesn't have with the app's page, which must
// never be kept as a script or a style sheet.
const isAsset = response => response.ok && !isHtml(response)

const keepAsset = async (cache, path) => {
  if (await cache.match(path)) {
    return
  }
  const asset = await fetch(path)
  if (!isAsset(asset)) {
    throw new Error(`Could not keep ${path}`)
  }
  await cache.put(path, asset)
}

// Keeps the app's page with the scripts and styles it names. The page goes
// last, so the kept app is always whole: if the signal drops halfway, the one
// kept before still opens.
const keepShell = async page => {
  const cache = await caches.open(CACHE)
  const html = await page.clone().text()
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
  await Promise.all(assets.map(([, path]) => keepAsset(cache, path)))
  await cache.put('/', page)
}

const install = async () => {
  const page = await fetch('/')
  if (!page.ok || !isHtml(page)) {
    throw new Error('Could not keep the app')
  }
  await keepShell(page)
  const cache = await caches.open(CACHE)
  await cache.addAll(EXTRAS)
}

self.addEventListener('install', event => {
  event.waitUntil(install())
  self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(
          keys.filter(key => key !== CACHE).map(key => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

const openPage = (event, url) => {
  // A song link's page carries that song's preview tags, so it never stands
  // in for the app shell. Neither does anything that isn't the app's page,
  // such as the podcast feed or an error.
  const isShell = !url.pathname.startsWith('/listen/')
  const fromNetwork = fetch(event.request).then(response => {
    if (isShell && response.ok && isHtml(response)) {
      event.waitUntil(keepShell(response.clone()).catch(() => {}))
    }
    return response
  })
  // A page that arrives after the kept app opened is still kept for next time.
  event.waitUntil(fromNetwork.catch(() => {}))

  const keptApp = () => caches.match('/')
  const answer = fromNetwork.catch(
    async () => (await keptApp()) ?? Response.error(),
  )
  // Files such as /feed.xml are not the app, however slowly they arrive.
  if (url.pathname.includes('.')) {
    return answer
  }
  const afterPatience = new Promise(resolve => {
    setTimeout(resolve, PAGE_PATIENCE_MS)
  }).then(async () => (await keptApp()) ?? answer)
  return Promise.race([answer, afterPatience])
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/')
  ) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(openPage(event, url))
    return
  }

  event.respondWith(
    caches.match(request).then(
      cached =>
        cached ??
        fetch(request).then(response => {
          if (url.pathname.startsWith('/assets/') && isAsset(response)) {
            const copy = response.clone()
            caches.open(CACHE).then(cache => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})
