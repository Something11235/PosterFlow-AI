export const MAX_AUTO_CONTINUATIONS = 3;

// Derive a single successor per request, even when two tabs recover the same segment.
export async function continuationId(parentRid) {
  const input = new TextEncoder().encode("posterflow:continuation:v1:" + parentRid.toLowerCase());
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", input), 0, 16);
  bytes[6] = (bytes[6] & 15) | 0x80;
  bytes[8] = (bytes[8] & 63) | 0x80;
  const hex = Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join("-");
}
