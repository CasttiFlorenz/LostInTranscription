import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { LocalSpeech } from "../src/local.ts";
import { Host } from "../src/host.ts";
const audio = await readFile("assets/audio/four.wav");
const sha = createHash("sha256").update(audio).digest("hex");
test("local language modes reach HTTP and refuse stale constrained backends", async () => {
  const calls = [];
  const transport = async (url) => {
    calls.push(new URL(url));
    if (url.endsWith("/health")) return Response.json({ language_modes: ["auto", "known"] });
    return Response.json({
      ok: true,
      status: "succeeded",
      input_audio_sha256: sha,
      text_raw: "内容",
    });
  };
  for (const mode of ["auto", "known"]) {
    const p = new LocalSpeech(undefined, undefined, undefined, transport, mode);
    await p.recognize(audio, new AbortController().signal, "粤语");
    assert.equal(calls.at(-1).searchParams.get("language_mode"), mode);
    assert.equal(calls.at(-1).searchParams.get("dialect"), "yue");
  }
  let n = 0;
  const old = new LocalSpeech(
    undefined,
    undefined,
    undefined,
    async () => {
      n++;
      return Response.json({ configured: true });
    },
    "known",
  );
  await assert.rejects(old.recognize(audio, new AbortController().signal, "粤语"), /Update/);
  assert.equal(n, 1);
});
test("known mode follows actual speaker even with shuffled listener and archives the mode", async () => {
  for (const mode of ["auto", "known"]) {
    const heard = [];
    const provider = {
      languageMode: mode,
      recognitionDialectSource: mode === "known" ? "speaker" : undefined,
      synthesize: async () => "",
      download: async () => audio,
      recognize: async (_b, _s, d) => {
        heard.push(d);
        return "转写";
      },
    };
    const root = await mkdtemp(join(tmpdir(), "lit-language-"));
    const host = new Host(root, provider, {
      pool: ["普通话", "粤语", "川渝话"],
      length: 4,
      mixed: false,
      seed: 1,
      shuffled: true,
      mode: "local",
    });
    // Fix a cross-dialect pair independently of pseudorandom schedule.
    host.log.seats[0].dialect = "粤语";
    host.log.seats[1].dialect = "普通话";
    for (let i = 0; i < 4; i++) await host.advance(host.address, {});
    assert.equal(host.status, "finished");
    assert.equal(heard[0], mode === "known" ? "粤语" : "普通话");
    assert.equal(host.log.languageMode, mode);
  }
});
