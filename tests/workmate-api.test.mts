import test from "node:test";
import assert from "node:assert/strict";
import { streamSse } from "../lib/workmate-api.ts";

// `ReadableStream`을 흉내 내는 최소 Mock — 주어진 블록들을 한 번씩 내보내고 끝낸다.
function fakeSseBody(blocks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index >= blocks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(blocks[index] + "\n\n"));
      index += 1;
    },
  });
}

test("streamSse calls onOpen once the response is confirmed ok, before reading any blocks", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(fakeSseBody(['event: task_proposal\ndata: {"proposal_id":"p1"}']), { status: 200 })) as typeof fetch;
  try {
    const seen: string[] = [];
    let openedBeforeFirstBlock = false;
    await streamSse(
      { apiBase: "http://test", token: "t" },
      "/stream",
      (block) => seen.push(block),
      new AbortController().signal,
      () => {
        openedBeforeFirstBlock = seen.length === 0;
      },
    );
    assert.equal(openedBeforeFirstBlock, true);
    assert.equal(seen.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("streamSse does not call onOpen when the response is not ok", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(null, { status: 401 })) as typeof fetch;
  try {
    let opened = false;
    await assert.rejects(() =>
      streamSse({ apiBase: "http://test", token: "t" }, "/stream", () => {}, new AbortController().signal, () => {
        opened = true;
      }),
    );
    assert.equal(opened, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("streamSse works without an onOpen callback (backward compatible)", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(fakeSseBody([]), { status: 200 })) as typeof fetch;
  try {
    await streamSse({ apiBase: "http://test", token: "t" }, "/stream", () => {}, new AbortController().signal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
