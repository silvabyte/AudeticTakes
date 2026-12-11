import { Effect, String } from 'effect'

import { Invalid, NotFound } from '../shared/api'
import type { AgentKeyId, CreatedAgentKey } from '../shared/domain'
import { agentKeyDisplayPrefix, newAgentKeySecret, sha256 } from './crypto'
import { Store } from './store'

const MAX_NAME_LENGTH = 60

export const listAgentKeys = Store.use(store => store.listAgentKeys)

export const createAgentKey = (name: string) =>
  Effect.gen(function* () {
    const store = yield* Store
    const trimmed = String.trim(name)
    if (String.isEmpty(trimmed) || trimmed.length > MAX_NAME_LENGTH) {
      return yield* new Invalid({
        message: `Name the key in 1-${MAX_NAME_LENGTH} characters, such as "Claude".`,
      })
    }
    const secret = newAgentKeySecret()
    const key = yield* store.createAgentKey({
      name: trimmed,
      prefix: agentKeyDisplayPrefix(secret),
      tokenHash: yield* sha256(secret),
    })
    const created: CreatedAgentKey = { key, secret }
    return created
  })

export const revokeAgentKey = (agentKeyId: AgentKeyId) =>
  Effect.gen(function* () {
    const store = yield* Store
    const isDeleted = yield* store.deleteAgentKey(agentKeyId)
    if (!isDeleted) {
      return yield* new NotFound({ resource: 'agent key' })
    }
  })
