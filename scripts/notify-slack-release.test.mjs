import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSlackReleaseMessage,
  escapeSlackText,
  parseReleaseNotes,
  postSlackRelease,
} from "./notify-slack-release.mjs";

test("normalizes manual release notes", () => {
  assert.deepEqual(parseReleaseNotes("- First fix\n* Second fix\n• Third fix\n\n"), [
    "First fix",
    "Second fix",
    "Third fix",
  ]);
});

test("builds a release message for the configured channel", () => {
  const payload = buildSlackReleaseMessage({
    channel: "C_RELEASE_NOTES",
    notes: ["Fix Portrait <-> Landscape routing", "Preserve chapter headings"],
    fromSha: "1111111111111111",
    toSha: "2222222222222222",
    deployedBy: "Vikas & Terra",
  });
  assert.equal(payload.channel, "C_RELEASE_NOTES");
  assert.match(payload.blocks[0].text.text, /AI Native Writer released/);
  assert.match(payload.blocks[2].text.text, /Fix Portrait &lt;-&gt; Landscape routing/);
  assert.match(payload.blocks[1].text.text, /Vikas &amp; Terra/);
  assert.match(payload.blocks[3].elements[1].url, /compare\/1111111111111111\.\.\.2222222222222222/);
});

test("escapes Slack control characters", () => {
  assert.equal(escapeSlackText("A & B < C > D"), "A &amp; B &lt; C &gt; D");
});

test("posts with the bot token without exposing it in the payload", async () => {
  let request;
  const result = await postSlackRelease({
    token: "xoxb-secret-test-token",
    payload: { channel: "C_RELEASE_NOTES", text: "Release" },
    fetchImpl: async (url, init) => {
      request = { url, init };
      return { ok: true, status: 200, json: async () => ({ ok: true, channel: "C_RELEASE_NOTES", ts: "1.2" }) };
    },
  });
  assert.deepEqual(result, { channel: "C_RELEASE_NOTES", timestamp: "1.2" });
  assert.equal(request.url, "https://slack.com/api/chat.postMessage");
  assert.equal(request.init.headers.authorization, "Bearer xoxb-secret-test-token");
  assert.doesNotMatch(request.init.body, /xoxb-secret-test-token/);
});

test("surfaces Slack API errors", async () => {
  await assert.rejects(
    postSlackRelease({
      token: "xoxb-test",
      payload: { channel: "C_RELEASE_NOTES", text: "Release" },
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: "not_in_channel" }) }),
    }),
    /not_in_channel/,
  );
});

