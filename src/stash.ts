import { Array, Effect, Order, Schema } from 'effect'

// NOTE: Field recordings are written here before upload so a dropped signal or a
// closed tab never loses a take. Entries are removed once the server has them.

export const StashedTake = Schema.Struct({
  id: Schema.String,
  audio: Schema.instanceOf(Blob),
  durationMs: Schema.Number,
  capturedAt: Schema.Number,
})
export type StashedTake = typeof StashedTake.Type

const DATABASE_NAME = 'audetic-takes'
const STORE_NAME = 'stashed-takes'

class StashError extends Schema.TaggedError<StashError>()('StashError', {
  message: Schema.String,
}) {}

const fail = (message: string) => new StashError({ message })

const openDatabase = Effect.callback<IDBDatabase, StashError>(resume => {
  const request = indexedDB.open(DATABASE_NAME, 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
  }
  request.onsuccess = () => resume(Effect.succeed(request.result))
  request.onerror = () => resume(Effect.fail(fail('Could not open storage.')))
})

const withStore = <A>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<A>,
) =>
  Effect.acquireUseRelease(
    openDatabase,
    database =>
      Effect.callback<A, StashError>(resume => {
        const transaction = database.transaction(STORE_NAME, mode)
        const request = run(transaction.objectStore(STORE_NAME))
        transaction.oncomplete = () => resume(Effect.succeed(request.result))
        transaction.onerror = () =>
          resume(Effect.fail(fail('Storage request failed.')))
        transaction.onabort = () =>
          resume(Effect.fail(fail('Storage request was aborted.')))
      }),
    database => Effect.sync(() => database.close()),
  )

export const putTake = (take: StashedTake) =>
  withStore('readwrite', store => store.put(take)).pipe(Effect.asVoid)

export const deleteTake = (id: string) =>
  withStore('readwrite', store => store.delete(id)).pipe(Effect.asVoid)

const byCapturedAt = Order.mapInput(
  Order.Number,
  (take: StashedTake) => take.capturedAt,
)

const decodeStashedTakes = Schema.decodeUnknownEffect(Schema.Array(StashedTake))

export const listTakes = withStore<Array<unknown>>('readonly', store =>
  store.getAll(),
).pipe(
  Effect.flatMap(decodeStashedTakes),
  Effect.map(takes => Array.sort(takes, byCapturedAt)),
)
