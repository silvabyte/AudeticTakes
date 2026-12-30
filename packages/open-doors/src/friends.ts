// Friends: the webring. Each site's manifest lists the other Audetic sites
// its artist links to, in the artist's order. There is no central registry:
// a reader discovers sites by walking these lists from the ones it already
// knows, as Audetic Tapes' Explore does from the artists a fan follows.

import { Array, Effect, Exit, Option, Schema } from 'effect'

import { type Manifest } from './manifest'

export const Friend = Schema.Struct({
  // The friend's origin, such as https://mara.band.
  origin: Schema.String,
  // The name the friend's own manifest gave when the artist added it.
  name: Schema.String,
})
export type Friend = typeof Friend.Type

// The origin a person most likely means by what they typed or pasted: a bare
// host (`mara.band`), a site link or a song link. Only http(s), and never a
// URL with credentials in it. A dot after the host, as when an address is
// copied from the end of a sentence, names the same site and is dropped.
export const normalizeOrigin = (input: string): Option.Option<string> => {
  const trimmed = input.trim()
  if (trimmed === '') {
    return Option.none()
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  if (!URL.canParse(withScheme)) {
    return Option.none()
  }
  const url = new URL(withScheme)
  const isWeb = url.protocol === 'https:' || url.protocol === 'http:'
  const hasCredentials = url.username !== '' || url.password !== ''
  return isWeb && !hasCredentials && url.hostname !== ''
    ? Option.some(url.origin.replace(/\.(?=(?::\d+)?$)/, ''))
    : Option.none()
}

// PRIVATE NETWORKS

// Names that only mean something on one machine or one local network.
const LOCAL_NAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
]

const ipv4Bytes = (host: string): Option.Option<ReadonlyArray<number>> => {
  const parts = host.split('.')
  return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part))
    ? Option.some(parts.map(Number))
    : Option.none()
}

const isPrivateIpv4 = ([a = 0, b = 0]: ReadonlyArray<number>): boolean =>
  a === 0 || // "this network"
  a === 10 ||
  a === 127 || // loopback
  (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
  (a === 169 && b === 254) || // link-local
  (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) ||
  (a === 198 && (b === 18 || b === 19)) || // benchmarking
  a >= 224 // multicast and reserved

// The eight 16-bit groups of an IPv6 address as URL serializes it (no
// brackets, lowercase, at most one `::`, no dotted IPv4 tail).
const ipv6Groups = (host: string): Option.Option<ReadonlyArray<number>> => {
  const [head = '', tail, ...rest] = host.split('::')
  if (rest.length > 0) {
    return Option.none()
  }
  const groupsOf = (part: string) =>
    part === '' ? [] : part.split(':').map(group => parseInt(group, 16))
  const left = groupsOf(head)
  const right = tail === undefined ? [] : groupsOf(tail)
  const zeros = 8 - left.length - right.length
  return zeros < 0 || (tail === undefined && zeros !== 0)
    ? Option.none()
    : Option.some([...left, ...globalThis.Array(zeros).fill(0), ...right])
}

const isPrivateIpv6 = (groups: ReadonlyArray<number>): boolean => {
  const [first = 0] = groups
  const embeddedIpv4 = [
    (groups[6] ?? 0) >> 8,
    (groups[6] ?? 0) & 0xff,
    (groups[7] ?? 0) >> 8,
    (groups[7] ?? 0) & 0xff,
  ]
  const firstSixZero = groups.slice(0, 6).every(group => group === 0)
  const mapped =
    groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff
  const nat64 =
    first === 0x64 &&
    groups[1] === 0xff9b &&
    groups.slice(2, 6).every(group => group === 0)
  return (
    firstSixZero || // ::, ::1 and IPv4-compatible addresses
    (first & 0xfe00) === 0xfc00 || // unique local
    (first & 0xffc0) === 0xfe80 || // link-local
    (first & 0xff00) === 0xff00 || // multicast
    ((mapped || nat64) && isPrivateIpv4(embeddedIpv4))
  )
}

// Whether `url` (an origin or any http(s) URL) points at this machine or a
// private network: localhost, a loopback, private or link-local IP address,
// a one-word intranet name, or a local-only name such as nas.local. Only the
// address as written is checked; a public name can still resolve to a
// private address. A URL that doesn't parse counts as private, so callers
// that refuse private addresses refuse it too.
export const isPrivateNetworkUrl = (url: string): boolean => {
  if (!URL.canParse(url)) {
    return true
  }
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) {
    return Option.match(ipv6Groups(host.slice(1, -1)), {
      onNone: () => true,
      onSome: isPrivateIpv6,
    })
  }
  return Option.match(ipv4Bytes(host), {
    onSome: isPrivateIpv4,
    onNone: () =>
      host === 'localhost' ||
      !host.includes('.') ||
      LOCAL_NAME_SUFFIXES.some(suffix => host.endsWith(suffix)),
  })
}

export const MAX_SITE_NAME_LENGTH = 100

// Control characters and the invisible marks that reorder text (bidi
// overrides), which a hostile manifest could use to disguise a name.
const UNSAFE_NAME_CHARACTERS =
  /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu

// A site's name as safe to show and to republish: one line, no control or
// bidi characters, at most MAX_SITE_NAME_LENGTH characters. A name that is
// empty after cleaning becomes `fallback` (usually the origin).
export const siteName = (name: string, fallback: string): string => {
  const clean = name
    .replace(UNSAFE_NAME_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const short = [...clean].slice(0, MAX_SITE_NAME_LENGTH).join('').trim()
  return short === '' ? fallback : short
}

const sameOrigin = (left: string, right: string): boolean => {
  const maybeLeft = normalizeOrigin(left)
  return (
    Option.isSome(maybeLeft) &&
    Option.contains(normalizeOrigin(right), maybeLeft.value)
  )
}

// Whether `manifest` lists `origin` among its friends.
export const listsFriend = (manifest: Manifest, origin: string): boolean =>
  Array.some(manifest.friends, friend => sameOrigin(friend.origin, origin))

// WALKING THE RING

export interface ExploredSite {
  readonly origin: string
  // From the site's own manifest when it was read, otherwise the name the
  // first site that lists it gave.
  readonly name: string
  // 0 for a starting site, 1 for its friends, 2 for theirs.
  readonly hops: number
  // The sites that were read and list this one, in the order they were found.
  readonly listedBy: ReadonlyArray<string>
  // Those of `listedBy` that this site lists back. Known only for sites whose
  // manifest was read.
  readonly mutualWith: ReadonlyArray<string>
  readonly maybeManifest: Option.Option<Manifest>
}

export interface Exploration {
  // Every site found, nearest first, in the order found.
  readonly sites: ReadonlyArray<ExploredSite>
  // Sites whose manifest could not be read.
  readonly unreachable: ReadonlyArray<string>
}

export interface WalkOptions<E, R> {
  // Where to start, such as the sites a fan follows.
  readonly from: ReadonlyArray<string>
  readonly readManifest: (origin: string) => Effect.Effect<Manifest, E, R>
  // How far to go. Manifests are read for sites closer than this; the sites
  // at exactly `hops` are known from their listers alone. Default 2.
  readonly hops?: number
  // Stops finding new sites past this many. Default 100.
  readonly maxSites?: number
  // Manifest reads in flight at once. Default 4.
  readonly concurrency?: number
}

// NOTE: Mutable while the walk runs; copied out into ExploredSite at the end.
interface Found {
  readonly origin: string
  name: string
  readonly hops: number
  readonly listedBy: Array<string>
  maybeManifest: Option.Option<Manifest>
}

// NOTE: Reads at most one manifest per site, and none for the outermost ring,
// so a walk costs each artist at most one request. A site that can't be read
// stays in the result (it may be down for a moment) and is named in
// `unreachable`.
export const walkFriends = <E, R>(
  options: WalkOptions<E, R>,
): Effect.Effect<Exploration, never, R> =>
  Effect.gen(function* () {
    const maxHops = options.hops ?? 2
    const maxSites = options.maxSites ?? 100
    const concurrency = options.concurrency ?? 4
    const found = new Map<string, Found>()
    const unreachable: Array<string> = []

    const discover = (
      origin: string,
      name: string,
      hops: number,
      maybeLister: Option.Option<string>,
    ): Option.Option<Found> => {
      const existing = found.get(origin)
      if (existing !== undefined) {
        if (
          Option.isSome(maybeLister) &&
          !existing.listedBy.includes(maybeLister.value)
        ) {
          existing.listedBy.push(maybeLister.value)
        }
        return Option.none()
      }
      if (found.size >= maxSites) {
        return Option.none()
      }
      const site: Found = {
        origin,
        name,
        hops,
        listedBy: Option.toArray(maybeLister),
        maybeManifest: Option.none(),
      }
      found.set(origin, site)
      return Option.some(site)
    }

    const starts = Array.getSomes(
      Array.map(options.from, from =>
        Option.flatMap(normalizeOrigin(from), origin =>
          discover(origin, origin, 0, Option.none()),
        ),
      ),
    )

    const visit = (
      ring: ReadonlyArray<Found>,
    ): Effect.Effect<ReadonlyArray<Found>, never, R> =>
      Effect.gen(function* () {
        const read = yield* Effect.forEach(
          ring,
          site =>
            // NOTE: Any failure, defect or throw while reading one site makes
            // it unreachable; it never ends the walk.
            Effect.map(
              Effect.exit(
                Effect.suspend(() => options.readManifest(site.origin)),
              ),
              exit => ({
                site,
                maybeManifest: Exit.isSuccess(exit)
                  ? Option.some(exit.value)
                  : Option.none(),
              }),
            ),
          { concurrency },
        )
        const next: Array<Found> = []
        for (const { site, maybeManifest } of read) {
          if (Option.isNone(maybeManifest)) {
            unreachable.push(site.origin)
            continue
          }
          const manifest = maybeManifest.value
          site.maybeManifest = maybeManifest
          site.name = siteName(manifest.name, site.name)
          if (site.hops >= maxHops) {
            continue
          }
          for (const friend of manifest.friends) {
            const maybeOrigin = normalizeOrigin(friend.origin)
            if (Option.isNone(maybeOrigin)) {
              continue
            }
            const discovered = discover(
              maybeOrigin.value,
              siteName(friend.name, maybeOrigin.value),
              site.hops + 1,
              Option.some(site.origin),
            )
            if (Option.isSome(discovered)) {
              next.push(discovered.value)
            }
          }
        }
        return next.filter(site => site.hops < maxHops)
      })

    const walk = (ring: ReadonlyArray<Found>): Effect.Effect<void, never, R> =>
      Array.isReadonlyArrayEmpty(ring)
        ? Effect.void
        : Effect.flatMap(visit(ring), walk)
    yield* walk(starts.filter(site => site.hops < maxHops))

    // NOTE: Sites were found ring by ring, so insertion order is nearest
    // first.
    const sites = Array.map([...found.values()], (site): ExploredSite => ({
      origin: site.origin,
      name: site.name,
      hops: site.hops,
      listedBy: [...site.listedBy],
      mutualWith: Option.match(site.maybeManifest, {
        onNone: () => [],
        onSome: manifest =>
          Array.filter(site.listedBy, lister => listsFriend(manifest, lister)),
      }),
      maybeManifest: site.maybeManifest,
    }))
    const exploration: Exploration = { sites, unreachable }
    return exploration
  })
