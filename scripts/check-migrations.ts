// Enforces append-only D1 migrations.
//
// Artists' databases have already applied every migration that shipped in a
// release, so a released migration must never change. This compares
// `migrations/*.sql` in the working tree against the most recent `v*` tag
// reachable from HEAD and fails if a released file was modified, deleted or
// renamed, or if a new file does not sort after every released one. It then
// applies every migration in order to an in-memory SQLite database.
//
// Run: bun scripts/check-migrations.ts

import { Database } from 'bun:sqlite'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = 'migrations'
const errors: Array<string> = []

const git = (...args: Array<string>) => {
  const result = spawnSync('git', args, { encoding: 'utf8' })
  return result.status === 0 ? result.stdout : undefined
}

const prefixOf = (file: string) => {
  const match = /^(\d+)_.+\.sql$/.exec(file)
  return match ? Number(match[1]) : undefined
}

const current = existsSync(DIR)
  ? readdirSync(DIR)
      .filter(file => file.endsWith('.sql'))
      .sort()
  : []

for (const file of current) {
  if (prefixOf(file) === undefined) {
    errors.push(`${DIR}/${file}: name must look like 0001_description.sql`)
  }
}
const prefixes = current.map(prefixOf).filter(n => n !== undefined)
const duplicates = prefixes.filter((n, i) => prefixes.indexOf(n) !== i)
for (const n of new Set(duplicates)) {
  errors.push(`more than one migration uses the number ${n}`)
}

// 1. Append-only against the last release.
const tag = git(
  'describe',
  '--tags',
  '--abbrev=0',
  '--match',
  'v*',
  'HEAD',
)?.trim()
if (!tag) {
  console.log(
    'notice: no v* tag reachable from HEAD; skipping the append-only check.',
  )
} else {
  const released = (git('ls-tree', '--name-only', tag, `${DIR}/`) ?? '')
    .split('\n')
    .map(path => path.replace(`${DIR}/`, ''))
    .filter(file => file.endsWith('.sql'))

  for (const file of released) {
    const path = join(DIR, file)
    if (!existsSync(path)) {
      errors.push(`${path} shipped in ${tag} but was deleted or renamed`)
      continue
    }
    const before = git('show', `${tag}:${DIR}/${file}`)
    if (before !== readFileSync(path, 'utf8')) {
      errors.push(
        `${path} shipped in ${tag} but was modified; add a new migration instead`,
      )
    }
  }

  const releasedMax = Math.max(
    0,
    ...released.map(prefixOf).filter(n => n !== undefined),
  )
  for (const file of current.filter(f => !released.includes(f))) {
    const n = prefixOf(file)
    if (n !== undefined && n <= releasedMax) {
      errors.push(
        `${DIR}/${file} is new since ${tag} but its number ${n} is not greater than ${releasedMax}`,
      )
    }
  }
  console.log(
    `Compared ${DIR}/ against ${tag} (${released.length} released migration(s)).`,
  )
}

// 2. Every migration applies cleanly, in order, to an empty database.
const ordered = [...current].sort(
  (a, b) => (prefixOf(a) ?? 0) - (prefixOf(b) ?? 0),
)
const db = new Database(':memory:')
db.exec('PRAGMA foreign_keys = ON;')
for (const file of ordered) {
  try {
    db.exec(readFileSync(join(DIR, file), 'utf8'))
  } catch (error) {
    errors.push(
      `${DIR}/${file} failed to apply: ${error instanceof Error ? error.message : error}`,
    )
    break
  }
}
db.close()

if (errors.length > 0) {
  console.error('Migration check failed:')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}
console.log(
  `Migrations OK: ${ordered.length} file(s) applied to an in-memory SQLite database.`,
)
