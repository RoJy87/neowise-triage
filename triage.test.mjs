import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createTriageServer } from "./server.mjs";

let server;
let baseUrl;

before(async () => {
  server = createTriageServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
});

function postRaw(body) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

function postText(text) {
  return postRaw(JSON.stringify({ text }));
}

test("returns ready topic and non-empty draft for valid input", async () => {
  const response = await postText("Когда вы доставите заказ?");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "delivery");
  assert.ok(body.draft.trim().length > 0);
});

test("rejects empty, whitespace, non-string and broken JSON input", async (t) => {
  const cases = [
    ["empty string", JSON.stringify({ text: "" })],
    ["whitespace", JSON.stringify({ text: "   " })],
    ["missing field", JSON.stringify({})],
    ["non-string", JSON.stringify({ text: 42 })],
    ["broken JSON", "{"],
  ];

  for (const [name, body] of cases) {
    await t.test(name, async () => {
      const response = await postRaw(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { status: "invalid_input" });
    });
  }
});

test("returns manual_review on every model failure", async (t) => {
  const failures = [
    "[timeout]",
    "[error]",
    "[bad-json]",
    "[bad-topic]",
    "[empty-draft]",
  ];

  for (const marker of failures) {
    await t.test(marker, async () => {
      const started = Date.now();
      const response = await postText(`${marker} Нужна помощь`);
      const elapsed = Date.now() - started;
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        status: "manual_review",
        topic: null,
        draft: null,
      });
      if (marker === "[timeout]") {
        assert.ok(elapsed < 1000, `timeout took ${elapsed} ms`);
      }
    });
  }
});
