const BASE64_CHUNK_SIZE = 16384;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export const MAX_INLINE_FILE_BYTES = 5 * 1024 * 1024;

export function decodeBase64Utf8(b64: string): string {
  if (!b64) return "";
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return utf8Decoder.decode(bytes);
}

export function encodeUtf8Base64(text: string): string {
  if (!text) return "";
  const bytes = utf8Encoder.encode(text);
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(""));
}
