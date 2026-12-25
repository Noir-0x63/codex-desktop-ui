import { describe, expect, it } from "vitest";
import { decodeBase64Utf8, encodeUtf8Base64, MAX_INLINE_FILE_BYTES } from "../src/lib/utils/base64";

describe("chunked UTF-8 base64 codec", () => {
  it("roundtrips empty strings, ASCII, and multibyte UTF-8 text", () => {
    expect(encodeUtf8Base64("")).toBe("");
    expect(decodeBase64Utf8("")).toBe("");

    const sample = "Hola mundo — código Rust/Svelte 🚀 日本語 café\nline 2";
    const encoded = encodeUtf8Base64(sample);
    expect(decodeBase64Utf8(encoded)).toBe(sample);
  });

  it("handles multi-megabyte payloads across chunk boundaries without stack overflow", () => {
    const chunk = "0123456789abcdef".repeat(64);
    const large = chunk.repeat(2048);
    expect(large.length).toBeGreaterThan(2_000_000);
    expect(MAX_INLINE_FILE_BYTES).toBe(5 * 1024 * 1024);

    const started = performance.now();
    const encoded = encodeUtf8Base64(large);
    const decoded = decodeBase64Utf8(encoded);
    const elapsed = performance.now() - started;

    expect(decoded.length).toBe(large.length);
    expect(decoded.slice(0, 64)).toBe(large.slice(0, 64));
    expect(decoded.slice(-64)).toBe(large.slice(-64));
    expect(elapsed).toBeLessThan(1000);
  });
});
