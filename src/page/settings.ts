import { Array, Effect, Option, Schema } from 'effect'
import { AsyncData, Command, Submodel, Update } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { describeFailure, withApi } from '../api'
import { appVersion, changelogUrl } from '../appVersion'
import { streamRouter } from '../route'
import { Fan, Profile } from '../shared/domain'
import { asyncView, formatDate, pageHeaderView } from '../ui'
import * as AgentAccess from './agentAccess'

// MODEL

const FansData = AsyncData.Schema(Schema.Array(Fan), Schema.String)

export const ProfileForm = defineTaggedUnion({
  Loading: {},
  Editing: { name: Schema.String, tagline: Schema.String },
  Saving: { name: Schema.String, tagline: Schema.String },
  Failed: { reason: Schema.String },
})
export type ProfileForm = typeof ProfileForm.Type

export const Model = Schema.Struct({
  profile: ProfileForm,
  maybeSavedNotice: Schema.Option(Schema.String),
  fans: FansData.schema,
  agentAccess: AgentAccess.Model,
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  ChangedName: { value: Schema.String },
  ChangedTagline: { value: Schema.String },
  SubmittedProfile: {},
  SucceededLoadProfile: { profile: Profile },
  FailedLoadProfile: { reason: Schema.String },
  SucceededSaveProfile: { profile: Profile },
  FailedSaveProfile: { reason: Schema.String },
  SucceededLoadFans: { fans: Schema.Array(Fan) },
  FailedLoadFans: { reason: Schema.String },
  GotAgentAccessMessage: { message: AgentAccess.Message },
})
export type Message = typeof Message.Type

// COMMAND

const LoadProfile = Command.define('LoadProfile', {
  messages: [Message.SucceededLoadProfile, Message.FailedLoadProfile],
  execute: withApi(client => client.public.catalog()).pipe(
    Effect.map(catalog =>
      Message.SucceededLoadProfile({ profile: catalog.profile }),
    ),
    Effect.catch(error =>
      Effect.succeed(
        Message.FailedLoadProfile({ reason: describeFailure(error) }),
      ),
    ),
  ),
})

const SaveProfile = Command.define('SaveProfile', {
  args: { profile: Profile },
  messages: [Message.SucceededSaveProfile, Message.FailedSaveProfile],
  execute: ({ profile }) =>
    withApi(client => client.studio.updateProfile({ payload: profile })).pipe(
      Effect.map(saved => Message.SucceededSaveProfile({ profile: saved })),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedSaveProfile({ reason: describeFailure(error) }),
        ),
      ),
    ),
})

const LoadFans = Command.define('LoadFans', {
  messages: [Message.SucceededLoadFans, Message.FailedLoadFans],
  execute: withApi(client => client.studio.fans()).pipe(
    Effect.map(fans => Message.SucceededLoadFans({ fans })),
    Effect.catch(error =>
      Effect.succeed(
        Message.FailedLoadFans({ reason: describeFailure(error) }),
      ),
    ),
  ),
})

// INIT

const toGotAgentAccessMessage = (message: AgentAccess.Message): Message =>
  Message.GotAgentAccessMessage({ message })

export const init = (): Update.Return<Model, Message> => {
  const agentAccessInit = AgentAccess.init()
  return {
    model: {
      profile: ProfileForm.Loading(),
      maybeSavedNotice: Option.none(),
      fans: FansData.Loading(),
      agentAccess: agentAccessInit.model,
    },
    commands: [
      LoadProfile(),
      LoadFans(),
      ...Command.mapMessages(
        agentAccessInit.commands ?? [],
        toGotAgentAccessMessage,
      ),
    ],
  }
}

// UPDATE

export type UpdateReturn = Update.Return<Model, Message>

const editing = (
  model: Model,
  modify: (form: { name: string; tagline: string }) => {
    name: string
    tagline: string
  },
): Model =>
  ProfileForm.match(model.profile, {
    Editing: form =>
      modifyFields(model, {
        profile: () => ProfileForm.Editing(modify(form)),
        maybeSavedNotice: () => Option.none(),
      }),
    Loading: () => model,
    Saving: () => model,
    Failed: () => model,
  })

const foldAgentAccess = Update.foldChild({
  update: AgentAccess.update,
  read: (model: Model) => Option.some(model.agentAccess),
  write: (model, nextAgentAccess) =>
    modifyFields(model, { agentAccess: () => nextAgentAccess }),
  toParentMessage: toGotAgentAccessMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ChangedName: ({ value }) => ({
      model: editing(model, form => ({ ...form, name: value })),
    }),
    ChangedTagline: ({ value }) => ({
      model: editing(model, form => ({ ...form, tagline: value })),
    }),
    SubmittedProfile: () =>
      model.profile._tag === 'Editing'
        ? {
            model: modifyFields(model, {
              profile: () =>
                ProfileForm.Saving({
                  name:
                    model.profile._tag === 'Editing' ? model.profile.name : '',
                  tagline:
                    model.profile._tag === 'Editing'
                      ? model.profile.tagline
                      : '',
                }),
            }),
            commands: [
              SaveProfile({
                profile: {
                  name: model.profile.name,
                  tagline: model.profile.tagline,
                },
              }),
            ],
          }
        : { model },
    SucceededLoadProfile: ({ profile }) => ({
      model: modifyFields(model, {
        profile: () => ProfileForm.Editing(profile),
      }),
    }),
    FailedLoadProfile: ({ reason }) => ({
      model: modifyFields(model, {
        profile: () => ProfileForm.Failed({ reason }),
      }),
    }),
    SucceededSaveProfile: ({ profile }) => ({
      model: modifyFields(model, {
        profile: () => ProfileForm.Editing(profile),
        maybeSavedNotice: () =>
          Option.some('Saved. Your public page is updated.'),
      }),
    }),
    FailedSaveProfile: ({ reason }) =>
      ProfileForm.match<UpdateReturn>(model.profile, {
        Saving: ({ name, tagline }) => ({
          model: modifyFields(model, {
            profile: () => ProfileForm.Editing({ name, tagline }),
            maybeSavedNotice: () => Option.some(reason),
          }),
        }),
        Editing: () => ({ model }),
        Loading: () => ({ model }),
        Failed: () => ({ model }),
      }),
    SucceededLoadFans: ({ fans }) => ({
      model: modifyFields(model, {
        fans: () => FansData.Success({ data: fans }),
      }),
    }),
    FailedLoadFans: ({ reason }) => ({
      model: modifyFields(model, {
        fans: () => FansData.Failure({ error: reason }),
      }),
    }),
    GotAgentAccessMessage: ({ message: agentAccessMessage }) =>
      foldAgentAccess(model, agentAccessMessage),
  })

// VIEW

const profileFormView = (
  name: string,
  tagline: string,
  isSaving: boolean,
  model: Model,
  h: HtmlBuilder<Message>,
): Html =>
  h.form(
    [h.Class('flex flex-col gap-4'), h.OnSubmit(Message.SubmittedProfile())],
    [
      h.label(
        [h.Class('label'), h.For('profile-name')],
        ['Artist or band name'],
      ),
      h.input([
        h.Id('profile-name'),
        h.Class('field text-xl'),
        h.Value(name),
        h.OnInput(value => Message.ChangedName({ value })),
      ]),
      h.label([h.Class('label'), h.For('profile-tagline')], ['Tagline']),
      h.textarea([
        h.Id('profile-tagline'),
        h.Class('field min-h-24'),
        h.Placeholder('A line about the music'),
        h.Value(tagline),
        h.OnInput(value => Message.ChangedTagline({ value })),
      ]),
      h.div(
        [h.Class('flex flex-wrap items-center gap-3')],
        [
          h.button(
            [h.Type('submit'), h.Class('key key-signal'), h.Disabled(isSaving)],
            [isSaving ? 'Saving…' : 'Save'],
          ),
          h.a([h.Href(streamRouter()), h.Class('key')], ['View public page']),
          Option.match(model.maybeSavedNotice, {
            onNone: () => h.empty,
            onSome: notice =>
              h.span(
                [h.Class('text-sm text-ink-soft'), h.AriaLive('polite')],
                [notice],
              ),
          }),
        ],
      ),
    ],
  )

const fansView = (fans: ReadonlyArray<Fan>, h: HtmlBuilder<Message>): Html =>
  Array.match(fans, {
    onEmpty: () =>
      h.p(
        [h.Class('label py-6 text-center')],
        ['No fans yet — share your page'],
      ),
    onNonEmpty: nonEmptyFans =>
      h.div(
        [h.Class('overflow-x-auto')],
        [
          h.table(
            [h.Class('w-full text-left text-sm')],
            [
              h.thead(
                [],
                [
                  h.tr(
                    [h.Class('label')],
                    Array.map(
                      ['Name', 'Username', 'Email', 'Phone', 'Mail', 'Joined'],
                      heading =>
                        h.th([h.Class('py-2 pr-4 font-normal')], [heading]),
                    ),
                  ),
                ],
              ),
              h.tbody(
                [h.Class('divide-y divide-alu-dark')],
                Array.map(nonEmptyFans, fan =>
                  h.keyed('tr')(
                    fan.id,
                    [],
                    [
                      h.td([h.Class('py-2 pr-4')], [fan.fullName]),
                      h.td(
                        [h.Class('py-2 pr-4 font-mono text-xs')],
                        [fan.username],
                      ),
                      h.td([h.Class('py-2 pr-4')], [fan.email]),
                      h.td(
                        [h.Class('py-2 pr-4')],
                        [Option.getOrElse(fan.maybePhone, () => '—')],
                      ),
                      h.td(
                        [h.Class('py-2 pr-4')],
                        [
                          Option.match(fan.maybeMailingAddress, {
                            onNone: () => '—',
                            onSome: address =>
                              `${address.city}${address.country === '' ? '' : `, ${address.country}`}`,
                          }),
                        ],
                      ),
                      h.td(
                        [h.Class('py-2 pr-4 text-ink-soft')],
                        [formatDate(fan.createdAt)],
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
  })

const versionView = (h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('label text-center')],
    [
      `Audetic Takes v${appVersion} · `,
      h.a(
        [
          h.Href(changelogUrl),
          h.Target('_blank'),
          h.Rel('noopener noreferrer'),
          h.Class('underline underline-offset-2 hover:text-signal'),
        ],
        ['What’s new'],
      ),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h): Html =>
  h.div(
    [h.Class('flex flex-col gap-6')],
    [
      pageHeaderView('Studio', 'Settings', [], h),
      h.section(
        [h.Class('panel flex flex-col gap-4 p-4 sm:p-5')],
        [
          h.h2([h.Class('label')], ['Public profile']),
          ProfileForm.match(model.profile, {
            Loading: () => h.p([h.Class('label')], ['Loading…']),
            Failed: ({ reason }) =>
              h.p([h.Role('alert'), h.Class('text-signal')], [reason]),
            Editing: ({ name, tagline }) =>
              profileFormView(name, tagline, false, model, h),
            Saving: ({ name, tagline }) =>
              profileFormView(name, tagline, true, model, h),
          }),
        ],
      ),
      h.section(
        [h.Class('panel flex flex-col gap-4 p-4 sm:p-5')],
        [
          h.div(
            [h.Class('flex items-baseline justify-between')],
            [
              h.h2([h.Class('label')], ['Fans']),
              Option.match(AsyncData.getData(model.fans), {
                onNone: () => h.empty,
                onSome: fans =>
                  h.span([h.Class('label')], [`${fans.length} total`]),
              }),
            ],
          ),
          asyncView(model.fans, fans => fansView(fans, h), h),
        ],
      ),
      h.submodel({
        slotId: 'agent-access',
        model: model.agentAccess,
        view: AgentAccess.view,
        toParentMessage: toGotAgentAccessMessage,
      }),
      versionView(h),
    ],
  ),
)
