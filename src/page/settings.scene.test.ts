import { Option } from 'effect'
import { Command, click, expect, given, role, scene, text } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { type Neighbor, type Profile } from '../shared/domain'
import {
  AddNeighbor,
  Message,
  NeighborExploration,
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

const neighbor = (origin: string, name: string): Neighbor => ({
  origin,
  name,
  addedAt: 0,
  maybeVerifiedAt: Option.some(0),
  listsBack: false,
})

const mara = neighbor('https://mara.band', 'Mara')
const kelp = neighbor('https://kelp.example', 'Kelp')

const setup = (
  neighbors: ReadonlyArray<Neighbor>,
  exploration: NeighborExploration,
) => {
  const loaded = [
    Message.SucceededLoadProfile({ profile }),
    Message.SucceededLoadNeighbors({ neighbors }),
  ].reduce((model, message) => update(model, message).model, init().model)
  return modifyFields(loaded, { neighborExploration: () => exploration })
}

const explored = NeighborExploration.Explored({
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

const addKelp = role('button', { name: 'Add Kelp as a neighbor' })

describe('setup neighbor suggestions', () => {
  test('offers each site the neighbors list, with who lists it', () => {
    scene(
      { update, view },
      given(setup([mara], explored)),
      expect(role('list', { name: 'Suggested neighbors' })).toExist(),
      expect(text('gulls.example · via Mara, Low Tide')).toExist(),
      expect(text('One neighbor didn’t answer.')).toExist(),
      click(addKelp),
      Command.resolve(
        AddNeighbor({ url: kelp.origin }),
        Message.SucceededAddNeighbor({ neighbors: [mara, kelp] }),
      ),
      expect(addKelp).toBeAbsent(),
      expect(role('button', { name: 'Add Gulls as a neighbor' })).toExist(),
    )
  })

  test('says so when the neighbors list no one new', () => {
    scene(
      { update, view },
      given(
        setup(
          [mara],
          NeighborExploration.Explored({
            suggestions: [],
            unreachableCount: 0,
          }),
        ),
      ),
      expect(text('Your neighbors don’t list anyone new yet.')).toExist(),
    )
  })

  test('is hidden until there is a neighbor to explore from', () => {
    scene(
      { update, view },
      given(setup([], NeighborExploration.NotStarted())),
      expect(role('button', { name: '→ Explore' })).toBeAbsent(),
    )
  })
})
