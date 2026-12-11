// NOTE: Vite replaces __APP_VERSION__ at build time. Vitest uses its own
// config without that define, so the typeof guard keeps tests from throwing.
export const appVersion: string =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

export const changelogUrl =
  'https://github.com/silvabyte/AudeticTakes/blob/main/CHANGELOG.md'
