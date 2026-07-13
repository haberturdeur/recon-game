import assert from "node:assert/strict";
import test from "node:test";
import { createRequestId } from "../client/request-id.js";

test("request IDs work when Web Crypto has no randomUUID on a plain LAN origin", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: {} });
  try {
    const first = createRequestId();
    const second = createRequestId();
    assert.match(first, /^lan-/);
    assert.notEqual(first, second);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
  }
});

test("request IDs use getRandomValues when that is the only Web Crypto UUID primitive", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues: (bytes: Uint8Array) => { bytes.forEach((_, index) => { bytes[index] = index + 1; }); return bytes; } },
  });
  try {
    assert.equal(createRequestId(), "01020304-0506-4708-890a-0b0c0d0e0f10");
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
  }
});
