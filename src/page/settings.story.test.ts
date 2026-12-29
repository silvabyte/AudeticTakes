import { Option } from 'effect'
import { AsyncData } from 'foldkit'
import {
  Command,
  expectNoOutMessage,
  expectOutMessage,
  given,
  message,
  model,
  story,
} from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { LinkShare } from '../shareLink'
import {
  type Friend,
  MAX_COUNT_IN_SECONDS,
  type Profile,
} from '../shared/domain'
import {
  AddFriend,
  ArrangeFriends,
  CheckFriends,
  ExploreFriends,
  FriendExploration,
  FriendWork,
  Message,
  OutMessage,
  PhotoChange,
  ProfileForm,
  RecorderForm,
  RemoveFriend,
  RemovePhoto,
  SaveProfile,
  SaveRecorderSettings,
  SharePublicPage,
  UploadPhoto,
  init,
  movedFriend,
  update,
} from './settings'

const withCountIn = (countInSeconds: number) =>
  modifyFields(init().model, {
    recorder: () =>
      RecorderForm.Editing({ countInSeconds, maybeNotice: Option.none() }),
  })

describe('setup count-in', () => {
  test('changing the count-in saves it and tells the recorder', () => {
    story(
      update,
      given(withCountIn(3)),
      message(Message.SelectedCountIn({ seconds: 4 })),
      model(saving => {
        expect(saving.recorder).toEqual(
          RecorderForm.Saving({
            countInSeconds: 4,
            previousCountInSeconds: 3,
          }),
        )
      }),
      Command.resolve(
        SaveRecorderSettings,
        Message.SucceededSaveRecorderSettings({
          settings: { countInSeconds: 4 },
        }),
      ),
      expectOutMessage(
        OutMessage.SavedRecorderSettings({ settings: { countInSeconds: 4 } }),
      ),
      model(saved => {
        expect(saved.recorder).toEqual(
          RecorderForm.Editing({
            countInSeconds: 4,
            maybeNotice: Option.some('Saved'),
          }),
        )
      }),
    )
  })

  test('a failed save puts the previous count-in back', () => {
    story(
      update,
      given(withCountIn(3)),
      message(Message.SelectedCountIn({ seconds: 0 })),
      Command.resolve(
        SaveRecorderSettings,
        Message.FailedSaveRecorderSettings({ reason: 'No connection.' }),
      ),
      expectNoOutMessage(),
      model(failed => {
        expect(failed.recorder).toEqual(
          RecorderForm.Editing({
            countInSeconds: 3,
            maybeNotice: Option.some('No connection.'),
          }),
        )
      }),
    )
  })

  test('the count-in stays between off and the maximum', () => {
    story(
      update,
      given(withCountIn(MAX_COUNT_IN_SECONDS)),
      message(Message.SelectedCountIn({ seconds: MAX_COUNT_IN_SECONDS + 1 })),
      Command.expectNone(),
    )
    story(
      update,
      given(withCountIn(0)),
      message(Message.SelectedCountIn({ seconds: -1 })),
      Command.expectNone(),
    )
  })
})

describe('setup share public page', () => {
  test('copying the link says so', () => {
    story(
      update,
      given(init().model),
      message(Message.ClickedSharePublicPage()),
      model(sharing => {
        expect(sharing.publicLink).toEqual(LinkShare.Sharing())
      }),
      Command.resolve(
        SharePublicPage,
        Message.CompletedSharePublicPage({ outcome: 'Copied' }),
      ),
      model(copied => {
        expect(copied.publicLink).toEqual(LinkShare.Copied())
      }),
    )
  })

  test('sharing or closing the share sheet goes back to the button', () => {
    story(
      update,
      given(init().model),
      message(Message.ClickedSharePublicPage()),
      Command.resolve(
        SharePublicPage,
        Message.CompletedSharePublicPage({ outcome: 'Cancelled' }),
      ),
      model(cancelled => {
        expect(cancelled.publicLink).toEqual(LinkShare.Idle())
      }),
    )
  })

  test('a failed copy explains itself', () => {
    story(
      update,
      given(init().model),
      message(Message.ClickedSharePublicPage()),
      Command.resolve(
        SharePublicPage,
        Message.FailedSharePublicPage({ reason: 'Couldn’t copy the link.' }),
      ),
      model(failed => {
        expect(failed.publicLink).toEqual(
          LinkShare.Failed({ reason: 'Couldn’t copy the link.' }),
        )
      }),
    )
  })

  test('a second click while sharing does nothing', () => {
    story(
      update,
      given(
        modifyFields(init().model, { publicLink: () => LinkShare.Sharing() }),
      ),
      message(Message.ClickedSharePublicPage()),
      Command.expectNone(),
    )
  })
})

const savedProfile: Profile = {
  name: 'The Wrens',
  tagline: 'Porch songs',
  bio: '',
  links: [{ label: '', url: 'https://instagram.com/wrens' }],
  maybePhotoUrl: Option.none(),
}

const withProfile = update(
  init().model,
  Message.SucceededLoadProfile({ profile: savedProfile }),
).model

const draftOf = (model: typeof withProfile) =>
  ProfileForm.match(model.profile, {
    Editing: ({ draft }) => draft,
    Saving: ({ draft }) => draft,
    Loading: () => {
      throw new Error('not loaded')
    },
    Failed: () => {
      throw new Error('not loaded')
    },
  })

describe('setup profile', () => {
  test('links can be added, filled in, moved up and removed, then saved', () => {
    story(
      update,
      given(withProfile),
      message(Message.ClickedAddLink()),
      message(Message.ChangedLinkUrl({ key: 1, value: 'wrens.bandcamp.com' })),
      message(Message.ChangedLinkLabel({ key: 1, value: 'Buy the record' })),
      message(Message.ClickedMoveLinkUp({ key: 1 })),
      model(edited => {
        expect(draftOf(edited).links).toEqual([
          { key: 1, label: 'Buy the record', url: 'wrens.bandcamp.com' },
          { key: 0, label: '', url: 'https://instagram.com/wrens' },
        ])
      }),
      message(Message.ClickedRemoveLink({ key: 0 })),
      message(Message.ChangedBio({ value: 'Three friends.' })),
      message(Message.SubmittedProfile()),
      model(saving => {
        expect(saving.profile._tag).toBe('Saving')
      }),
      Command.resolve(
        SaveProfile({
          profile: {
            name: 'The Wrens',
            tagline: 'Porch songs',
            bio: 'Three friends.',
            links: [{ label: 'Buy the record', url: 'wrens.bandcamp.com' }],
          },
        }),
        Message.SucceededSaveProfile({
          profile: {
            ...savedProfile,
            bio: 'Three friends.',
            links: [
              { label: 'Buy the record', url: 'https://wrens.bandcamp.com/' },
            ],
          },
        }),
      ),
      model(saved => {
        expect(draftOf(saved).links).toEqual([
          {
            key: 0,
            label: 'Buy the record',
            url: 'https://wrens.bandcamp.com/',
          },
        ])
        expect(saved.maybeSavedNotice).toEqual(
          Option.some('Saved · public page updated'),
        )
      }),
    )
  })

  test('a refused save keeps what was typed and says why', () => {
    story(
      update,
      given(withProfile),
      message(Message.ChangedLinkUrl({ key: 0, value: 'javascript:x' })),
      message(Message.SubmittedProfile()),
      Command.resolve(
        SaveProfile,
        Message.FailedSaveProfile({ reason: 'Link 1 isn’t a web address.' }),
      ),
      model(failed => {
        expect(draftOf(failed).links[0]?.url).toBe('javascript:x')
        expect(failed.maybeSavedNotice).toEqual(
          Option.some('Link 1 isn’t a web address.'),
        )
      }),
    )
  })

  test('a new photo is saved at once and keeps unsaved typing', () => {
    const file = new File([new Uint8Array([1])], 'band.jpg', {
      type: 'image/jpeg',
    })
    story(
      update,
      given(withProfile),
      message(Message.ChangedTagline({ value: 'Not saved yet' })),
      message(Message.SelectedPhotoFiles({ files: [file] })),
      model(uploading => {
        expect(uploading.photo).toEqual(PhotoChange.Uploading())
      }),
      Command.resolve(
        UploadPhoto({ file }),
        Message.SucceededUploadPhoto({
          profile: {
            ...savedProfile,
            maybePhotoUrl: Option.some('/api/photos/new'),
          },
        }),
      ),
      model(uploaded => {
        expect(uploaded.photo).toEqual(PhotoChange.Idle())
        expect(
          Option.flatMap(uploaded.savedProfile, saved => saved.maybePhotoUrl),
        ).toEqual(Option.some('/api/photos/new'))
        expect(draftOf(uploaded).tagline).toBe('Not saved yet')
      }),
    )
  })

  test('removing the photo can fail, and says so', () => {
    story(
      update,
      given(withProfile),
      message(Message.ClickedRemovePhoto()),
      Command.resolve(
        RemovePhoto,
        Message.FailedRemovePhoto({ reason: 'No connection.' }),
      ),
      model(failed => {
        expect(failed.photo).toEqual(
          PhotoChange.Failed({ reason: 'No connection.' }),
        )
      }),
    )
  })
})

// FRIENDS

const friend = (origin: string, name: string): Friend => ({
  origin,
  name,
  addedAt: 0,
  maybeVerifiedAt: Option.some(0),
  listsBack: false,
})

const mara = friend('https://mara.band', 'Mara')
const lowTide = friend('https://lowtide.workers.dev', 'Low Tide')
const kelp = friend('https://kelp.example', 'Kelp')

const withFriends = (friends: ReadonlyArray<Friend>) =>
  update(init().model, Message.SucceededLoadFriends({ friends })).model

describe('setup friends', () => {
  test('adding a site reads it, then lists it last and clears the field', () => {
    story(
      update,
      given(withFriends([mara])),
      message(Message.ChangedFriendDraft({ value: '  lowtide.workers.dev ' })),
      message(Message.SubmittedFriend()),
      model(adding => {
        expect(adding.friendWork).toEqual(FriendWork.Adding())
      }),
      Command.resolve(
        AddFriend,
        Message.SucceededAddFriend({ friends: [mara, lowTide] }),
      ),
      model(added => {
        expect(added.friendDraft).toBe('')
        expect(added.friendWork).toEqual(FriendWork.Idle())
        expect(
          Option.map(AsyncData.getData(added.friends), list =>
            list.map(({ name }) => name),
          ),
        ).toEqual(Option.some(['Mara', 'Low Tide']))
      }),
    )
  })

  test('a site that can’t be added says why and keeps what was typed', () => {
    story(
      update,
      given(withFriends([])),
      message(Message.ChangedFriendDraft({ value: 'example.org' })),
      message(Message.SubmittedFriend()),
      Command.resolve(
        AddFriend,
        Message.FailedFriendWork({
          reason: 'example.org isn’t an Audetic site.',
        }),
      ),
      model(failed => {
        expect(failed.friendDraft).toBe('example.org')
        expect(failed.friendWork).toEqual(
          FriendWork.Failed({ reason: 'example.org isn’t an Audetic site.' }),
        )
      }),
      message(Message.ChangedFriendDraft({ value: 'mara.band' })),
      model(typing => {
        expect(typing.friendWork).toEqual(FriendWork.Idle())
      }),
    )
  })

  test('adding before the list has loaded shows the whole stored list', () => {
    story(
      update,
      given(
        update(init().model, Message.FailedLoadFriends({ reason: 'offline' }))
          .model,
      ),
      message(Message.ChangedFriendDraft({ value: 'kelp.example' })),
      message(Message.SubmittedFriend()),
      Command.resolve(
        AddFriend,
        Message.SucceededAddFriend({ friends: [mara, kelp] }),
      ),
      model(added => {
        expect(AsyncData.getData(added.friends)).toEqual(
          Option.some([mara, kelp]),
        )
        expect(added.friendWork).toEqual(FriendWork.Idle())
      }),
    )
  })

  test('the list arriving mid-add doesn’t cut the add short', () => {
    const typed = update(
      init().model,
      Message.ChangedFriendDraft({ value: 'kelp.example' }),
    ).model
    const adding = update(typed, Message.SubmittedFriend()).model
    const loaded = update(
      adding,
      Message.SucceededLoadFriends({ friends: [mara] }),
    ).model
    expect(loaded.friendWork).toEqual(FriendWork.Adding())
    expect(update(loaded, Message.SubmittedFriend()).commands ?? []).toEqual([])
  })

  test('an empty field adds nothing', () => {
    story(
      update,
      given(withFriends([])),
      message(Message.ChangedFriendDraft({ value: '   ' })),
      message(Message.SubmittedFriend()),
      Command.expectNone(),
    )
  })

  test('moving a friend saves the whole new order', () => {
    story(
      update,
      given(withFriends([mara, lowTide, kelp])),
      message(
        Message.ClickedMoveFriend({ origin: kelp.origin, direction: 'Up' }),
      ),
      Command.expectExact(
        ArrangeFriends({
          origins: [mara.origin, kelp.origin, lowTide.origin],
        }),
      ),
      Command.resolve(
        ArrangeFriends,
        Message.SucceededUpdateFriends({ friends: [mara, kelp, lowTide] }),
      ),
      model(moved => {
        expect(moved.friendWork).toEqual(FriendWork.Idle())
      }),
    )
  })

  test('removing a friend drops it from the list', () => {
    story(
      update,
      given(withFriends([mara, lowTide])),
      message(Message.ClickedRemoveFriend({ origin: mara.origin })),
      Command.resolve(
        RemoveFriend,
        Message.SucceededUpdateFriends({ friends: [lowTide] }),
      ),
      model(removed => {
        expect(AsyncData.getData(removed.friends)).toEqual(
          Option.some([lowTide]),
        )
      }),
    )
  })

  test('checking reads every friend again and shows what changed', () => {
    const renamed = { ...mara, name: 'Mara (duo)', listsBack: true }
    story(
      update,
      given(withFriends([mara, lowTide])),
      message(Message.ClickedCheckFriends()),
      model(checking => {
        expect(checking.friendWork).toEqual(FriendWork.Checking())
      }),
      Command.expectExact(CheckFriends()),
      Command.resolve(
        CheckFriends,
        Message.SucceededUpdateFriends({ friends: [renamed, lowTide] }),
      ),
      model(checked => {
        expect(AsyncData.getData(checked.friends)).toEqual(
          Option.some([renamed, lowTide]),
        )
      }),
    )
  })

  test('only one change runs at a time', () => {
    story(
      update,
      given(
        modifyFields(withFriends([mara, lowTide]), {
          friendWork: () => FriendWork.Checking(),
        }),
      ),
      message(Message.ClickedRemoveFriend({ origin: mara.origin })),
      message(
        Message.ClickedMoveFriend({ origin: mara.origin, direction: 'Down' }),
      ),
      message(Message.ClickedCheckFriends()),
      Command.expectNone(),
    )
  })
})

describe('setup friend suggestions', () => {
  const kelpSuggestion = {
    origin: kelp.origin,
    name: 'Kelp',
    viaNames: ['Mara'],
  }

  test('exploring walks the ring, then adding a suggestion adds it', () => {
    story(
      update,
      given(withFriends([mara])),
      message(Message.ClickedExploreFriends()),
      model(exploring => {
        expect(exploring.friendExploration).toEqual(
          FriendExploration.Exploring(),
        )
      }),
      Command.resolve(
        ExploreFriends,
        Message.CompletedExploreFriends({
          suggestions: [kelpSuggestion],
          unreachableCount: 0,
        }),
      ),
      model(explored => {
        expect(explored.friendExploration).toEqual(
          FriendExploration.Explored({
            suggestions: [kelpSuggestion],
            unreachableCount: 0,
          }),
        )
      }),
      message(Message.ClickedAddSuggestedFriend({ origin: kelp.origin })),
      model(adding => {
        expect(adding.friendWork).toEqual(FriendWork.Adding())
      }),
      Command.resolve(
        AddFriend({ url: kelp.origin }),
        Message.SucceededAddFriend({ friends: [mara, kelp] }),
      ),
      model(added => {
        expect(added.friendWork).toEqual(FriendWork.Idle())
      }),
    )
  })

  test('adds nothing while another change is saving', () => {
    story(
      update,
      given(
        modifyFields(withFriends([mara]), {
          friendWork: () => FriendWork.Saving(),
        }),
      ),
      message(Message.ClickedAddSuggestedFriend({ origin: kelp.origin })),
      model(still => {
        expect(still.friendWork).toEqual(FriendWork.Saving())
      }),
    )
  })
})

describe('movedFriend', () => {
  const list = [mara, lowTide, kelp]

  test('swaps a friend with the one above or below', () => {
    expect(movedFriend(list, lowTide.origin, 'Up')).toEqual(
      Option.some([lowTide.origin, mara.origin, kelp.origin]),
    )
    expect(movedFriend(list, lowTide.origin, 'Down')).toEqual(
      Option.some([mara.origin, kelp.origin, lowTide.origin]),
    )
  })

  test('cannot move past either end, or move a stranger', () => {
    expect(movedFriend(list, mara.origin, 'Up')).toEqual(Option.none())
    expect(movedFriend(list, kelp.origin, 'Down')).toEqual(Option.none())
    expect(movedFriend(list, 'https://stranger.example', 'Up')).toEqual(
      Option.none(),
    )
  })
})
