import { Option } from 'effect'
import { Command, click, expect, given, role, scene, text } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { type Friend, type Profile } from '../shared/domain'
import {
  AddFriend,
  FriendExploration,
  Message,
  init,
  update,
  view,
} from './settings'

const profile: Profile = {
  name: 'The Wrens',
  tagline: '',
  bio: '',
  links: [],
  maybePhotoUrl: Option.none(),
}

const friend = (origin: string, name: string): Friend => ({
  origin,
  name,
  addedAt: 0,
  maybeVerifiedAt: Option.some(0),
  listsBack: false,
})

const mara = friend('https://mara.band', 'Mara')
const kelp = friend('https://kelp.example', 'Kelp')

const setup = (
  friends: ReadonlyArray<Friend>,
  exploration: FriendExploration,
) => {
  const loaded = [
    Message.SucceededLoadProfile({ profile }),
    Message.SucceededLoadFriends({ friends }),
  ].reduce((model, message) => update(model, message).model, init().model)
  return modifyFields(loaded, { friendExploration: () => exploration })
}

const explored = FriendExploration.Explored({
  suggestions: [
    { origin: kelp.origin, name: 'Kelp', viaNames: ['Mara'] },
    {
      origin: 'https://gulls.example',
      name: 'Gulls',
      viaNames: ['Mara', 'Low Tide'],
    },
  ],
  unreachableCount: 1,
})

const addKelp = role('button', { name: 'Add Kelp as a friend' })

describe('setup friend suggestions', () => {
  test('offers each site the friends list, with who lists it', () => {
    scene(
      { update, view },
      given(setup([mara], explored)),
      expect(role('list', { name: 'Suggested friends' })).toExist(),
      expect(text('gulls.example · via Mara, Low Tide')).toExist(),
      expect(text('One friend didn’t answer.')).toExist(),
      click(addKelp),
      Command.resolve(
        AddFriend({ url: kelp.origin }),
        Message.SucceededAddFriend({ friends: [mara, kelp] }),
      ),
      expect(addKelp).toBeAbsent(),
      expect(role('button', { name: 'Add Gulls as a friend' })).toExist(),
    )
  })

  test('says so when the friends list no one new', () => {
    scene(
      { update, view },
      given(
        setup(
          [mara],
          FriendExploration.Explored({
            suggestions: [],
            unreachableCount: 0,
          }),
        ),
      ),
      expect(text('Your friends don’t list anyone new yet.')).toExist(),
    )
  })

  test('is hidden until there is a friend to explore from', () => {
    scene(
      { update, view },
      given(setup([], FriendExploration.NotStarted())),
      expect(role('button', { name: '→ Explore' })).toBeAbsent(),
    )
  })
})
