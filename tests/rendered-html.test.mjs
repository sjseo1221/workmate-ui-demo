import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(new Request("http://localhost/", { headers: { accept: "text/html" } }), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
}

test("Workmate 데모 첫 화면을 렌더링한다 (Token 입력 전 상태)", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>Workmate AI Demo<\/title>/i);
  // 사이드바 내비게이션은 인증 여부와 무관하게 항상 서버에서 렌더링된다.
  assert.match(html, /오늘 브리핑/);
  assert.match(html, /회의록 검색/);
  // 백엔드 연동 후에는 Token을 입력하기 전까지 어떤 업무 데이터(목업 포함)도
  // 미리 그리지 않는다. 실제 데이터는 클라이언트에서 Token을 넣고 Skill을
  // 호출한 뒤에만 나타난다.
  assert.match(html, /Bearer Token이 필요합니다/);
  assert.doesNotMatch(html, /QA 서버 빌드 배포/);
  assert.doesNotMatch(html, /codex-preview|SkeletonPreview/);
});
