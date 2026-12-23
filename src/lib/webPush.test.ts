import { describe, expect, it } from "vitest";
import { arrayBufferToBase64Url, urlBase64ToUint8Array } from "./webPush";

describe("webPush helpers", () => {
  it("converts base64url VAPID key to Uint8Array and back cleanly", () => {
    // 65-byte sample buffer similar to an uncompressed P-256 public key
    const sample = new Uint8Array(65);
    sample[0] = 0x04;
    for (let i = 1; i < sample.length; i++) sample[i] = i * 3;

    const encoded = arrayBufferToBase64Url(sample.buffer);
    expect(encoded).not.toMatch(/[+/=]/);

    const decoded = urlBase64ToUint8Array(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(sample));
  });

  it("handles empty ArrayBuffer safely", () => {
    expect(arrayBufferToBase64Url(null)).toBe("");
    expect(arrayBufferToBase64Url(new ArrayBuffer(0))).toBe("");
  });
});
