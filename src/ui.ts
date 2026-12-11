import { AsyncData } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'

import { type ReleaseStatus } from './shared/domain'

export const asyncView = <A, Message>(
  data: AsyncData.AsyncData<A, string>,
  onData: (data: A) => Html,
  h: HtmlBuilder<Message>,
): Html =>
  AsyncData.match(data, {
    onIdle: () => h.empty,
    onLoading: () =>
      h.p(
        [h.Class('label py-10 text-center'), h.AriaLive('polite')],
        ['Loading…'],
      ),
    onRefreshing: onData,
    onStale: ({ data: staleData }) => onData(staleData),
    onSuccess: onData,
    onFailure: error =>
      h.p(
        [h.Role('alert'), h.Class('py-10 text-center text-sm text-signal')],
        [error],
      ),
  })

export const pageHeaderView = <Message>(
  eyebrow: string,
  title: string,
  actions: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html =>
  h.header(
    [h.Class('flex flex-wrap items-end justify-between gap-4')],
    [
      h.div(
        [h.Class('min-w-0')],
        [
          h.p([h.Class('label')], [eyebrow]),
          h.h1(
            [
              h.Class(
                'truncate text-3xl font-medium tracking-tight sm:text-4xl',
              ),
            ],
            [title],
          ),
        ],
      ),
      h.div([h.Class('flex flex-wrap gap-2')], actions),
    ],
  )

const statusTone: Record<ReleaseStatus, string> = {
  Private: 'text-ink-faint',
  Shadow: 'text-ink-soft',
  Released: 'text-signal',
}

const statusName: Record<ReleaseStatus, string> = {
  Private: 'Private',
  Shadow: 'Teaser',
  Released: 'Released',
}

export const releaseStatusLabel = (status: ReleaseStatus): string =>
  statusName[status]

export const releaseChipView = <Message>(
  status: ReleaseStatus,
  h: HtmlBuilder<Message>,
): Html => h.span([h.Class(`chip ${statusTone[status]}`)], [statusName[status]])

export const formatDate = (epochMs: number): string =>
  new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(epochMs)

export const formatDateTime = (epochMs: number): string =>
  new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(epochMs)

export const indexLabel = (index: number): string =>
  String(index + 1).padStart(2, '0')
