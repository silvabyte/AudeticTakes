import { Effect, Schema, String } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import { Html } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { describeFailure, withApi } from '../api'
import { joinRouter } from '../route'
import { Viewer } from '../shared/domain'

// MODEL

export const Submission = defineTaggedUnion({
  Idle: {},
  Submitting: {},
  Failed: { reason: Schema.String },
})

export const Model = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
  submission: Submission,
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  ChangedUsername: { value: Schema.String },
  ChangedPassword: { value: Schema.String },
  SubmittedForm: {},
  SucceededSignIn: { viewer: Viewer },
  FailedSignIn: { reason: Schema.String },
})
export type Message = typeof Message.Type

export const OutMessage = defineMessageUnion({
  SignedIn: { viewer: Viewer },
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const SignIn = Command.define('SignIn', {
  args: { username: Schema.String, password: Schema.String },
  messages: [Message.SucceededSignIn, Message.FailedSignIn],
  execute: ({ username, password }) =>
    withApi(client =>
      client.session.signIn({ payload: { username, password } }),
    ).pipe(
      Effect.map(viewer => Message.SucceededSignIn({ viewer })),
      Effect.catchTag('NotSignedIn', () =>
        Effect.succeed(
          Message.FailedSignIn({
            reason: 'That username and password do not match.',
          }),
        ),
      ),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedSignIn({ reason: describeFailure(error) }),
        ),
      ),
    ),
})

// INIT

export const initModel = (): Model => ({
  username: '',
  password: '',
  submission: Submission.Idle(),
})

// UPDATE

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage
>

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ChangedUsername: ({ value }) => ({
      model: modifyFields(model, { username: () => value }),
    }),
    ChangedPassword: ({ value }) => ({
      model: modifyFields(model, { password: () => value }),
    }),
    SubmittedForm: () =>
      model.submission._tag === 'Submitting' ||
      String.isEmpty(String.trim(model.username)) ||
      String.isEmpty(model.password)
        ? { model }
        : {
            model: modifyFields(model, {
              submission: () => Submission.Submitting(),
            }),
            commands: [
              SignIn({ username: model.username, password: model.password }),
            ],
          },
    SucceededSignIn: ({ viewer }) => ({
      model: initModel(),
      outMessage: OutMessage.SignedIn({ viewer }),
    }),
    FailedSignIn: ({ reason }) => ({
      model: modifyFields(model, {
        password: () => '',
        submission: () => Submission.Failed({ reason }),
      }),
    }),
  })

// VIEW

export interface ViewInputs {
  // The server ended the artist's session while the app was open.
  readonly isSessionEnded: boolean
}

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { isSessionEnded }, h): Html =>
    h.div(
      [h.Class('mx-auto flex w-full max-w-sm flex-col gap-6 pt-8')],
      [
        h.div(
          [],
          [
            h.p([h.Class('label')], ['Welcome back']),
            h.h1([h.Class('text-4xl font-medium tracking-tight')], ['Sign in']),
            isSessionEnded
              ? h.p(
                  [h.Role('status'), h.Class('mt-3 text-sm text-ink-soft')],
                  [
                    'Your sign-in ended. Takes you haven’t saved are still on this device. Sign in to save them.',
                  ],
                )
              : h.empty,
          ],
        ),
        h.form(
          [
            h.Class('panel flex flex-col gap-4 p-5'),
            h.OnSubmit(Message.SubmittedForm()),
          ],
          [
            h.label([h.Class('label'), h.For('signin-username')], ['Username']),
            h.input([
              h.Id('signin-username'),
              h.Class('field'),
              h.Autocomplete('username'),
              h.Value(model.username),
              h.OnInput(value => Message.ChangedUsername({ value })),
            ]),
            h.label([h.Class('label'), h.For('signin-password')], ['Password']),
            h.input([
              h.Id('signin-password'),
              h.Type('password'),
              h.Class('field'),
              h.Autocomplete('current-password'),
              h.Value(model.password),
              h.OnInput(value => Message.ChangedPassword({ value })),
            ]),
            Submission.match(model.submission, {
              Idle: () => h.empty,
              Submitting: () => h.empty,
              Failed: ({ reason }) =>
                h.p(
                  [h.Role('alert'), h.Class('text-sm text-signal')],
                  [reason],
                ),
            }),
            h.button(
              [
                h.Type('submit'),
                h.Class('key key-signal mt-2'),
                h.Disabled(model.submission._tag === 'Submitting'),
              ],
              [
                model.submission._tag === 'Submitting'
                  ? 'Signing in…'
                  : 'Sign in',
              ],
            ),
          ],
        ),
        h.p(
          [h.Class('text-center text-sm text-ink-soft')],
          [
            'New here? ',
            h.a(
              [h.Href(joinRouter()), h.Class('text-signal underline')],
              ['Become a fan'],
            ),
          ],
        ),
      ],
    ),
)
