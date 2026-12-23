// Request bodies with `Content-Encoding: gzip` (05 §4.4: position batches are
// sent gzipped). Deno does not decode request bodies itself. The inflated body
// replaces the original one, so the rest of the API sees plain JSON.

/** Larger than any batch (120 fixes are about 30 KB). A gzip bomb stops here. */
const MAX_INFLATED_BYTES = 1_048_576;

/**
 * The request with its body inflated and `Content-Encoding` removed. The
 * request itself when it is not encoded. `null` for an encoding other than
 * gzip, a corrupt body or one that inflates beyond the limit.
 */
export async function inflateRequest(
  request: Request,
): Promise<Request | null> {
  const encoding = request.headers.get("content-encoding")?.trim()
    .toLowerCase();
  if (encoding === undefined || encoding === "" || encoding === "identity") {
    return request;
  }
  if (encoding !== "gzip" || request.body === null) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = request.body.pipeThrough(new DecompressionStream("gzip"))
      .getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_INFLATED_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  const headers = new Headers(request.headers);
  headers.delete("content-encoding");
  headers.set("content-length", String(size));
  return new Request(request.url, {
    method: request.method,
    headers,
    body,
  });
}
