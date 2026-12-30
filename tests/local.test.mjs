import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalSpeech } from "../src/local.ts";
import { Host, openArchive } from "../src/host.ts";
const audio = await readFile("assets/audio/four.wav");
const sha = createHash("sha256").update(audio).digest("hex");
const path = "/audio/" + "a".repeat(32) + "/output";
const signal = () => new AbortController().signal;
const json = (data) => Response.json({ ok: true, status: "succeeded", ...data });
function mock() {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/tts")) return json({ audio_url: path, audio_sha256: sha });
    if (url.includes("/audio/")) return new Response(audio);
    return json({ input_audio_sha256: sha, text_raw: " 原始转写。 " });
  };
  return { calls, provider: new LocalSpeech(undefined, undefined, undefined, fetch) };
}
test("local maps dialects, sends WAV bytes and preserves raw transcript", async () => {
  const { calls, provider: p } = mock();
  for (const [dialect, code] of [
    ["普通话", "zh"],
    ["粤语", "yue"],
    ["川渝话", "chuan"],
  ]) {
    const ref = await p.synthesize("测试", dialect, signal());
    assert.equal(JSON.parse(ref).url, "http://127.0.0.1:8011" + path);
    assert.deepEqual(await p.download(ref, signal()), audio);
    assert.equal(await p.recognize(audio, signal(), dialect), " 原始转写。 ");
    const [tts, download, asr] = calls.slice(-3);
    const body = JSON.parse(tts.init.body);
    assert.deepEqual(Object.keys(body).sort(), ["dialect", "request_id", "text"]);
    assert.equal(body.dialect, code);
    assert.equal(new URL(asr.url).searchParams.get("dialect"), code);
    assert.equal(asr.init.headers["Content-Type"], "audio/wav");
    assert.deepEqual(Buffer.from(asr.init.body), audio);
    assert.equal(download.init.redirect, "error");
  }
  const before = calls.length;
  await assert.rejects(p.synthesize("测试", "上海话", signal()), /supports/);
  await assert.rejects(p.recognize(audio, signal(), "上海话"), /supports/);
  await assert.rejects(p.synthesize(" ".repeat(2), "粤语", signal()), /1–120/);
  assert.equal(calls.length, before);
});
test("local rejects invalid URLs, paths, hashes and empty ASR", async () => {
  const { provider: p } = mock();
  for (const url of [
    "http://example.com" + path,
    "http://127.0.0.1:8011/audio/bad/output",
    "http://127.0.0.1:8011" + path + "?x=1",
  ])
    await assert.rejects(
      p.download(JSON.stringify({ url, sha256: sha }), signal()),
      /Invalid local audio URL/,
    );
  await assert.rejects(
    p.download(
      JSON.stringify({ url: "http://127.0.0.1:8011" + path, sha256: "0".repeat(64) }),
      signal(),
    ),
    /hash mismatch/,
  );
  for (const data of [
    { audio_url: "https://evil.test", audio_sha256: sha },
    { audio_url: path, audio_sha256: "bad" },
  ]) {
    const q = new LocalSpeech(undefined, undefined, undefined, async () => json(data));
    await assert.rejects(q.synthesize("测试", "粤语", signal()), /Invalid/);
  }
  for (const data of [
    { input_audio_sha256: "0".repeat(64), text_raw: "文本" },
    { input_audio_sha256: sha, text_raw: " " },
  ]) {
    const q = new LocalSpeech(undefined, undefined, undefined, async () => json(data));
    await assert.rejects(q.recognize(audio, signal(), "粤语"), /hash mismatch|empty text/);
  }
});
test("local passes cancellation to transport", async () => {
  const c = new AbortController();
  const p = new LocalSpeech(undefined, undefined, undefined, async (url, init) => {
    await new Promise((ok, no) =>
      init.signal.addEventListener("abort", () => no(init.signal.reason), { once: true }),
    );
  });
  const request = p.synthesize("测试", "粤语", c.signal);
  c.abort();
  await assert.rejects(request, { name: "AbortError" });
});
test("local Host completes 4/6/8 and mixed games; archives exact WAV offline", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-local-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const roles = new Set();
  for (const length of [4, 6, 8])
    for (const mixed of [false, true])
      for (const seed of [1, 1000]) {
        const { provider, calls } = mock();
        const h = new Host(root, provider, {
          pool: ["粤语", "川渝话"],
          length,
          mixed,
          seed,
          mode: "local",
          promptIndex: 0,
        });
        while (h.status !== "finished") {
          const v = h.view(),
            before = calls.length;
          await h.advance(v.address, { recording: audio, transcript: "手动听写" });
          assert.equal(h.index, v.address.step + 1);
          if (v.human) {
            roles.add(v.role);
            assert.equal(calls.length, before);
          }
        }
        const log = await openArchive(root, h.log.id);
        assert.equal(log.mode, "local");
        for (const move of log.moves.filter((m) => m.audio))
          assert.deepEqual(await readFile(join(h.directory, move.audio)), audio);
        if (!mixed) {
          assert.equal(calls.filter((c) => c.url.endsWith("/tts")).length, length / 2);
          assert.equal(calls.length, (length / 2) * 3);
        }
      }
  assert.deepEqual(roles, new Set(["generate", "recognize"]));
});
test("local service errors preserve the step and support manual retry", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-errors-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [status, code] of [
    [429, "GPU_BUSY"],
    [503, "MODEL_UNAVAILABLE"],
    [504, "INFERENCE_TIMEOUT"],
  ]) {
    const m = mock();
    const p = new LocalSpeech(undefined, undefined, undefined, async () =>
      Response.json({ error: { code }, job_id: "test-job" }, { status }),
    );
    const h = new Host(root, p, {
      pool: ["粤语", "川渝话"],
      length: 4,
      mixed: false,
      seed: 1,
      mode: "local",
    });
    await h.advance(h.address);
    assert.equal(h.status, "error");
    assert.equal(h.index, 0);
    assert.match(h.error, new RegExp(code));
    h.provider = m.provider;
    await h.advance(h.address);
    assert.equal(h.index, 1);
  }
});
test("cloud pause/resume drains old calls and discards late provider results", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-pause-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let release,
    calls = 0;
  const m = mock();
  const original = m.provider.synthesize.bind(m.provider);
  m.provider.synthesize = async (...args) => {
    calls++;
    if (calls === 1) return new Promise((ok) => (release = () => ok("late")));
    return original(...args);
  };
  const h = new Host(root, m.provider, {
    pool: ["粤语", "川渝话"],
    length: 4,
    mixed: false,
    seed: 1,
    mode: "cloud",
  });
  const old = h.advance(h.address);
  while (!release) await new Promise((ok) => setTimeout(ok, 1));
  h.pause();
  h.resume();
  const resumed = h.advance(h.address);
  release();
  await Promise.all([old, resumed]);
  assert.equal(h.index, 0);
  assert.equal(calls, 1);
  assert.equal(h.status, "ready");
  await h.advance(h.address);
  assert.equal(h.index, 1);
  assert.equal(calls, 2);
});

test("local pause retains in-flight synthesis and recognition without committing while paused", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-local-pause-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { provider, calls } = mock();
  const h = new Host(root, provider, {
    pool: ["普通话"],
    length: 4,
    mixed: false,
    seed: 1,
    mode: "local",
  });
  for (const method of ["synthesize", "recognize"]) {
    const original = provider[method].bind(provider);
    const started = Promise.withResolvers(),
      gate = Promise.withResolvers();
    provider[method] = async (...args) => {
      started.resolve();
      await gate.promise;
      return original(...args);
    };
    const index = h.index;
    const pending = h.advance(h.address);
    await started.promise;
    h.pause();
    gate.resolve();
    await pending;
    assert.equal(h.status, "paused");
    assert.equal(h.index, index);
    h.resume();
    await h.advance(h.address);
    assert.equal(h.index, index + 1);
  }
  assert.equal(calls.filter((c) => c.init.method === "POST").length, 2);
});
test("retry regenerates missing local audio instead of repeating a stale download", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-expired-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let requests = 0;
  const local = new LocalSpeech(undefined, undefined, undefined, async (url) => {
    if (url.endsWith("/tts")) {
      requests++;
      return json({ audio_url: path, audio_sha256: sha });
    }
    return requests === 1 ? new Response(null, { status: 404 }) : new Response(audio);
  });
  const host = new Host(root, local, {
    length: 4,
    mixed: false,
    seed: 0,
    mode: "local",
    pool: ["普通话"],
  });
  await host.advance(host.address);
  assert.match(host.error, /expired/);
  await host.advance(host.address);
  assert.equal(requests, 2);
  assert.equal(host.index, 1);
});
