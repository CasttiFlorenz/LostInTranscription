import test from "node:test";
import assert from "node:assert/strict";
import { offlineProvider } from "../src/offline.ts";
import { paths } from "../src/bailian.ts";
const signal = new AbortController().signal;
test("offline contracts: synthesis, unauthenticated download, exact bytes to ASR", async (t) => {
  const m = await offlineProvider("assets/audio");
  t.after(m.close);
  const text = "宫廷玉液酒，一百八一杯。";
  const url = await m.provider.synthesize(text, "粤语", signal);
  const bytes = await m.provider.download(url, signal);
  assert.equal(await m.provider.recognize(bytes, signal), text);
  assert.deepEqual(
    m.events.map((x) => x.auth),
    [true, false, true],
  );
  assert.deepEqual(m.events.at(-1).bytes, bytes);
  await assert.rejects(m.provider.download("https://example.invalid/audio", signal), /Blocked/);
  Object.assign(m.fault, { path: paths.asr, empty: true });
  await assert.rejects(m.provider.recognize(bytes, signal), /empty text/);
  Object.assign(m.fault, { path: "/four.wav", status: 410 });
  await assert.rejects(m.provider.download(url, signal), /expired/);
  Object.assign(m.fault, { path: paths.tts, status: 429 });
  await assert.rejects(m.provider.synthesize(text, "普通话", signal), /rate limit/);
  Object.assign(m.fault, { path: paths.tts, status: 200, empty: false, delay: 100 });
  m.provider.timeoutMs = 10;
  await assert.rejects(m.provider.synthesize(text, "普通话", signal), { name: "TimeoutError" });
  await assert.rejects(m.provider.synthesize(text, "普通话", AbortSignal.abort()), {
    name: "AbortError",
  });
});

import { Bailian } from "../src/bailian.ts";
import { ExpiredAudioError } from "../src/provider.ts";
import { serviceError } from "../src/service-error.ts";

test("a free-tier 403 identifies quota exhaustion without echoing server messages", async () => {
  const client = new Bailian(
    {
      key: "mock",
      base: "https://example.invalid",
      ttsModel: "qwen-audio-3.1-tts-flash",
      asrModel: "test",
      voices: {},
    },
    undefined,
    1000,
    async () =>
      Response.json(
        { code: "AllocationQuota.FreeTierOnly", message: "private text", request_id: "req-42" },
        { status: 403 },
      ),
  );
  await assert.rejects(client.synthesize("test", "普通话", signal), (error) => {
    assert.match(error.message, /Speech synthesis.*403.*Free quota exhausted.*req-42/);
    assert.doesNotMatch(error.message, /private text|API key/);
    return true;
  });
});

test("auth failures, denied access and expired downloads require different actions", async () => {
  const response = (status) => new Response("not JSON", { status });
  assert.match((await serviceError(response(401), "Speech recognition")).message, /API key/);
  assert.match((await serviceError(response(403), "Speech recognition")).message, /permissions/);
  assert.ok((await serviceError(response(403), "Audio download")) instanceof ExpiredAudioError);
  const nested = Response.json(
    { error: { code: "AllocationQuota.FreeTierOnly", param: "sk-test" } },
    { status: 403 },
  );
  const err = await serviceError(nested, "Speech recognition");
  assert.match(err.message, /Free quota exhausted/);
  assert.doesNotMatch(err.message, /sk-test/);
});
