import { Option, Redacted, Schema } from 'effect'
import { AsyncData } from 'foldkit'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { AgentKey, AgentKeyId } from '../shared/domain'
import {
  CopyFeedback,
  CopyText,
  CreateAgentKey,
  CreateForm,
  Message,
  NewKey,
  Revoke,
  RevokeAgentKey,
  initModel,
  update,
} from './agentAccess'

const CopyArgs = Schema.Struct({ text: Schema.Redacted(Schema.String) })

const existingKey: AgentKey = {
  id: AgentKeyId.make('key-1'),
  name: 'Claude',
  prefix: 'atk_ab12',
  createdAt: 1_700_000_000_000,
  maybeLastUsedAt: Option.none(),
}

const grokKey: AgentKey = {
  id: AgentKeyId.make('key-2'),
  name: 'Grok',
  prefix: 'atk_cd34',
  createdAt: 1_700_000_100_000,
  maybeLastUsedAt: Option.none(),
}

const ready = modifyFields(initModel(), {
  keys: () => AsyncData.Success({ data: [existingKey] }),
  maybeOrigin: () => Option.some('https://takes.example'),
})

describe('agent access', () => {
  test('creating a key shows its secret once, and Done hides it', () => {
    story(
      update,
      given(ready),
      message(Message.ChangedKeyName({ value: '  Grok  ' })),
      message(Message.SubmittedNewKey()),
      model(creating => {
        expect(creating.create).toEqual(CreateForm.Creating())
      }),
      Command.expectExact(CreateAgentKey),
      Command.resolve(
        CreateAgentKey,
        Message.SucceededCreateAgentKey({
          key: grokKey,
          secret: Redacted.make('atk_cd34-secret'),
        }),
      ),
      model(created => {
        expect(created.newKey._tag).toBe('Showing')
        expect(
          created.newKey._tag === 'Showing' &&
            Redacted.value(created.newKey.secret),
        ).toBe('atk_cd34-secret')
        expect(created.draftName).toBe('')
        expect(AsyncData.getData(created.keys)).toEqual(
          Option.some([grokKey, existingKey]),
        )
      }),
      message(Message.ClickedCopy({ target: 'ClaudeCodeCommand' })),
      Command.expectExact(CopyText),
      Command.resolve(
        CopyText,
        Message.SucceededCopyText({ target: 'ClaudeCodeCommand' }),
      ),
      model(copied => {
        expect(copied.copy).toEqual(
          CopyFeedback.Copied({ target: 'ClaudeCodeCommand' }),
        )
      }),
      message(Message.ClickedDone()),
      model(done => {
        expect(done.newKey).toEqual(NewKey.Hidden())
      }),
    )
  })

  test('the copied command carries the real key while it is shown, and a placeholder after', () => {
    const showing = modifyFields(ready, {
      newKey: () =>
        NewKey.Showing({
          name: 'Grok',
          secret: Redacted.make('atk_cd34-secret'),
        }),
    })
    const withKey = update(
      showing,
      Message.ClickedCopy({ target: 'AuthHeader' }),
    )
    const afterDone = update(
      update(showing, Message.ClickedDone()).model,
      Message.ClickedCopy({ target: 'AuthHeader' }),
    )
    const copiedText = (result: typeof withKey) =>
      Array.from(result.commands ?? []).flatMap(command =>
        Schema.is(CopyArgs)(command.args)
          ? [Redacted.value(command.args.text)]
          : [],
      )
    expect(copiedText(withKey)).toEqual([
      'Authorization: Bearer atk_cd34-secret',
    ])
    expect(copiedText(afterDone)).toEqual(['Authorization: Bearer <your key>'])
  })

  test('revoking a key asks for confirmation first', () => {
    story(
      update,
      given(ready),
      message(Message.ClickedRevoke({ agentKeyId: existingKey.id })),
      Command.expectNone(),
      model(confirming => {
        expect(confirming.revoke).toEqual(
          Revoke.Confirming({ agentKeyId: existingKey.id }),
        )
      }),
      message(Message.ClickedKeepKey()),
      model(kept => {
        expect(kept.revoke).toEqual(Revoke.Idle())
        expect(AsyncData.getData(kept.keys)).toEqual(Option.some([existingKey]))
      }),
      message(Message.ClickedConfirmRevoke({ agentKeyId: existingKey.id })),
      Command.expectNone(),
      message(Message.ClickedRevoke({ agentKeyId: existingKey.id })),
      message(Message.ClickedConfirmRevoke({ agentKeyId: existingKey.id })),
      Command.expectExact(RevokeAgentKey),
      Command.resolve(
        RevokeAgentKey,
        Message.SucceededRevokeAgentKey({ agentKeyId: existingKey.id }),
      ),
      model(revoked => {
        expect(revoked.revoke).toEqual(Revoke.Idle())
        expect(AsyncData.getData(revoked.keys)).toEqual(Option.some([]))
      }),
    )
  })

  test('a failed create keeps the name and shows why', () => {
    story(
      update,
      given(ready),
      message(Message.ChangedKeyName({ value: 'Claude' })),
      message(Message.SubmittedNewKey()),
      Command.resolve(
        CreateAgentKey,
        Message.FailedCreateAgentKey({ reason: 'That name is too long.' }),
      ),
      model(failed => {
        expect(failed.create).toEqual(
          CreateForm.Failed({ reason: 'That name is too long.' }),
        )
        expect(failed.draftName).toBe('Claude')
        expect(failed.newKey).toEqual(NewKey.Hidden())
      }),
    )
  })

  test('a blank name is caught before asking the server', () => {
    story(
      update,
      given(ready),
      message(Message.ChangedKeyName({ value: '   ' })),
      message(Message.SubmittedNewKey()),
      Command.expectNone(),
      model(rejected => {
        expect(rejected.create._tag).toBe('Failed')
      }),
    )
  })
})
