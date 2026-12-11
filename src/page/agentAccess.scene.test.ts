import { Option, Redacted } from 'effect'
import { AsyncData } from 'foldkit'
import { Command, click, expect, given, role, scene, text } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Tabs from '@foldkit/ui/tabs'

import { AgentKeyId } from '../shared/domain'
import { NewKey, initModel, update, view } from './agentAccess'

const ready = modifyFields(initModel(), {
  keys: () =>
    AsyncData.Success({
      data: [
        {
          id: AgentKeyId.make('key-1'),
          name: 'Claude',
          prefix: 'atk_ab12',
          createdAt: 1_700_000_000_000,
          maybeLastUsedAt: Option.none(),
        },
      ],
    }),
  maybeOrigin: () => Option.some('https://takes.example'),
})

describe('agent access view', () => {
  test('lists keys, switches agent apps, and confirms before revoking', () => {
    scene(
      { update, view },
      given(ready),
      expect(role('textbox', { name: 'New key name' })).toExist(),
      expect(text('Last used never', { exact: false })).toExist(),
      expect(role('tab', { name: 'Claude Code' })).toHaveAttr(
        'aria-selected',
        'true',
      ),
      expect(
        text(/claude mcp add --transport http audetic-takes/),
      ).toContainText('Bearer <your key>'),
      click(role('tab', { name: 'Other' })),
      Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab()),
      expect(text('https://takes.example/mcp')).toExist(),
      expect(text('https://takes.example/llms.txt')).toExist(),
      click(role('button', { name: 'Revoke Claude' })),
      expect(role('button', { name: 'Yes, revoke' })).toExist(),
      click(role('button', { name: 'Keep it' })),
      expect(role('button', { name: 'Yes, revoke' })).toBeAbsent(),
    )
  })

  test('shows a new key once with its own instructions until Done', () => {
    scene(
      { update, view },
      given(
        modifyFields(ready, {
          newKey: () =>
            NewKey.Showing({
              name: 'Grok',
              secret: Redacted.make('atk_cd34-secret'),
            }),
        }),
      ),
      expect(text(/won’t be shown again/)).toExist(),
      expect(text(/claude mcp add/)).toContainText('Bearer atk_cd34-secret'),
      expect(role('textbox', { name: 'New key name' })).toBeAbsent(),
      click(role('button', { name: 'Done' })),
      expect(text(/won’t be shown again/)).toBeAbsent(),
      expect(text(/claude mcp add/)).toContainText('Bearer <your key>'),
    )
  })
})
