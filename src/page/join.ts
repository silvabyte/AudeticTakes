import { Effect, Option, Schema, String } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { describeFailure, withApi } from '../api'
import { signInRouter } from '../route'
import { FanSignup } from '../shared/api'
import { MailingAddress, Viewer } from '../shared/domain'

// MODEL

export const Submission = defineTaggedUnion({
  Idle: {},
  Submitting: {},
  Failed: { reason: Schema.String },
})

export const FieldName = Schema.Literals([
  'username',
  'fullName',
  'email',
  'password',
  'phone',
  'line1',
  'line2',
  'city',
  'region',
  'postalCode',
  'country',
])
export type FieldName = typeof FieldName.Type

export const Model = Schema.Struct({
  username: Schema.String,
  fullName: Schema.String,
  email: Schema.String,
  password: Schema.String,
  phone: Schema.String,
  wantsMail: Schema.Boolean,
  line1: Schema.String,
  line2: Schema.String,
  city: Schema.String,
  region: Schema.String,
  postalCode: Schema.String,
  country: Schema.String,
  submission: Submission,
})
export type Model = typeof Model.Type

// MESSAGE

export const Message = defineMessageUnion({
  ChangedField: { field: FieldName, value: Schema.String },
  ToggledMail: {},
  SubmittedForm: {},
  SucceededJoin: { viewer: Viewer },
  FailedJoin: { reason: Schema.String },
})
export type Message = typeof Message.Type

export const OutMessage = defineMessageUnion({
  SignedIn: { viewer: Viewer },
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

const Join = Command.define('Join', {
  args: { signup: FanSignup },
  messages: [Message.SucceededJoin, Message.FailedJoin],
  execute: ({ signup }) =>
    withApi(client => client.session.joinAsFan({ payload: signup })).pipe(
      Effect.map(viewer => Message.SucceededJoin({ viewer })),
      Effect.catch(error =>
        Effect.succeed(Message.FailedJoin({ reason: describeFailure(error) })),
      ),
    ),
})

// INIT

export const initModel = (): Model => ({
  username: '',
  fullName: '',
  email: '',
  password: '',
  phone: '',
  wantsMail: false,
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
  submission: Submission.Idle(),
})

// UPDATE

export type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage
>

const nonEmpty = (value: string): Option.Option<string> =>
  Option.liftPredicate(String.trim(value), String.isNonEmpty)

const mailingAddress = (model: Model): Option.Option<MailingAddress> =>
  model.wantsMail
    ? Option.some({
        line1: String.trim(model.line1),
        line2: String.trim(model.line2),
        city: String.trim(model.city),
        region: String.trim(model.region),
        postalCode: String.trim(model.postalCode),
        country: String.trim(model.country),
      })
    : Option.none()

const toSignup = (model: Model): FanSignup => ({
  username: model.username,
  fullName: model.fullName,
  email: model.email,
  password: model.password,
  maybePhone: nonEmpty(model.phone),
  maybeMailingAddress: mailingAddress(model),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ChangedField: ({ field, value }) => {
      const change: Partial<Record<FieldName, () => string>> = {
        [field]: () => value,
      }
      return { model: modifyFields(model, change) }
    },
    ToggledMail: () => ({
      model: modifyFields(model, { wantsMail: isOn => !isOn }),
    }),
    SubmittedForm: () =>
      model.submission._tag === 'Submitting'
        ? { model }
        : {
            model: modifyFields(model, {
              submission: () => Submission.Submitting(),
            }),
            commands: [Join({ signup: toSignup(model) })],
          },
    SucceededJoin: ({ viewer }) => ({
      model: initModel(),
      outMessage: OutMessage.SignedIn({ viewer }),
    }),
    FailedJoin: ({ reason }) => ({
      model: modifyFields(model, {
        submission: () => Submission.Failed({ reason }),
      }),
    }),
  })

// VIEW

interface FieldSpec {
  readonly field: FieldName
  readonly label: string
  readonly type?: string
  readonly autocomplete: string
  readonly isRequired?: boolean
}

const fieldView = (
  model: Model,
  spec: FieldSpec,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-1.5')],
    [
      h.label(
        [h.Class('label'), h.For(`join-${spec.field}`)],
        [spec.isRequired === true ? spec.label : `${spec.label} (optional)`],
      ),
      h.input([
        h.Id(`join-${spec.field}`),
        h.Type(spec.type ?? 'text'),
        h.Class('field'),
        h.Autocomplete(spec.autocomplete),
        h.Required(spec.isRequired === true),
        h.Value(model[spec.field]),
        h.OnInput(value => Message.ChangedField({ field: spec.field, value })),
      ]),
    ],
  )

const accountFields: ReadonlyArray<FieldSpec> = [
  {
    field: 'fullName',
    label: 'Full name',
    autocomplete: 'name',
    isRequired: true,
  },
  {
    field: 'username',
    label: 'Username',
    autocomplete: 'username',
    isRequired: true,
  },
  {
    field: 'email',
    label: 'Email',
    type: 'email',
    autocomplete: 'email',
    isRequired: true,
  },
  {
    field: 'password',
    label: 'Password',
    type: 'password',
    autocomplete: 'new-password',
    isRequired: true,
  },
  { field: 'phone', label: 'Phone', type: 'tel', autocomplete: 'tel' },
]

const addressFields: ReadonlyArray<FieldSpec> = [
  {
    field: 'line1',
    label: 'Address',
    autocomplete: 'address-line1',
    isRequired: true,
  },
  { field: 'line2', label: 'Apt, suite', autocomplete: 'address-line2' },
  {
    field: 'city',
    label: 'City',
    autocomplete: 'address-level2',
    isRequired: true,
  },
  { field: 'region', label: 'State / region', autocomplete: 'address-level1' },
  {
    field: 'postalCode',
    label: 'Postal code',
    autocomplete: 'postal-code',
    isRequired: true,
  },
  {
    field: 'country',
    label: 'Country',
    autocomplete: 'country-name',
    isRequired: true,
  },
]

export const view = Submodel.defineView<Model, Message>((model, h): Html =>
  h.div(
    [h.Class('mx-auto flex w-full max-w-lg flex-col gap-6 pt-8')],
    [
      h.div(
        [],
        [
          h.p([h.Class('label')], ['Fan club']),
          h.h1(
            [h.Class('text-4xl font-medium tracking-tight')],
            ['Become a fan'],
          ),
          h.p(
            [h.Class('mt-2 text-ink-soft')],
            ['Get new songs first, plus news about drops and shows.'],
          ),
        ],
      ),
      h.form(
        [
          h.Class('panel flex flex-col gap-4 p-5'),
          h.OnSubmit(Message.SubmittedForm()),
        ],
        [
          ...accountFields.map(spec => fieldView(model, spec, h)),
          h.label(
            [h.Class('flex items-center gap-3 py-1')],
            [
              h.input([
                h.Type('checkbox'),
                h.Class('size-5 accent-signal'),
                h.Checked(model.wantsMail),
                h.OnChange(() => Message.ToggledMail()),
              ]),
              h.span([], ['Send me merch and mail (adds a mailing address)']),
            ],
          ),
          model.wantsMail
            ? h.fieldset(
                [
                  h.Class(
                    'grid gap-4 border-t border-alu-dark pt-4 sm:grid-cols-2',
                  ),
                ],
                addressFields.map(spec => fieldView(model, spec, h)),
              )
            : h.empty,
          Submission.match(model.submission, {
            Idle: () => h.empty,
            Submitting: () => h.empty,
            Failed: ({ reason }) =>
              h.p([h.Role('alert'), h.Class('text-sm text-signal')], [reason]),
          }),
          h.button(
            [
              h.Type('submit'),
              h.Class('key key-signal mt-2'),
              h.Disabled(model.submission._tag === 'Submitting'),
            ],
            [model.submission._tag === 'Submitting' ? 'Joining…' : 'Join'],
          ),
        ],
      ),
      h.p(
        [h.Class('text-center text-sm text-ink-soft')],
        [
          'Already a fan? ',
          h.a(
            [h.Href(signInRouter()), h.Class('text-signal underline')],
            ['Sign in'],
          ),
        ],
      ),
    ],
  ),
)
