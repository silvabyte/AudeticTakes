// Reads a response body up to a byte limit, cancelling the stream as soon as
// it goes over, so a remote server can't make the Worker buffer more than
// `limit` bytes.

export type Download =
  | { readonly _tag: 'Downloaded'; readonly bytes: Uint8Array }
  | { readonly _tag: 'TooLarge' }

export const readCapped = async (
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Download> => {
  if (body === null) {
    return { _tag: 'Downloaded', bytes: new Uint8Array() }
  }
  const reader = body.getReader()
  const chunks: Array<Uint8Array> = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      return { _tag: 'TooLarge' }
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { _tag: 'Downloaded', bytes }
}
