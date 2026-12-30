import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host, saveFeedback, openArchive, archives } from "../src/host.ts";
import { offlineProvider } from "../src/offline.ts";
import { transcriptDisplay } from "../src/transcript.ts";

test("display conversion preserves raw transcript and dialect vocabulary", () => {
  const raw = "門口掉到，兜兜掉，兜兜套他。";
  assert.equal(transcriptDisplay(raw), "门口掉到，兜兜掉，兜兜套他。");
  assert.equal(transcriptDisplay(raw, true), raw);
  assert.equal(transcriptDisplay("佢話唔係咁。"), "佢话唔系咁。");
});
test("custom topic requires first human reader and feedback persists by step", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-options-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const m = await offlineProvider("assets/audio");
  t.after(m.close);
  const options = {
    length: 4,
    mixed: true,
    seed: 1,
    mode: "offline-demo",
    pool: ["普通话"],
    humanPosition: "first",
    promptText: "明天下午三点在图书馆见。",
  };
  assert.throws(
    () => new Host(root, m.provider, { ...options, humanPosition: "listen" }),
    /human first speaker/,
  );
  assert.throws(
    () => new Host(root, m.provider, { ...options, mixed: false }),
    /human first speaker/,
  );
  assert.throws(
    () => new Host(root, m.provider, { ...options, promptText: " ".repeat(3) }),
    /1–120/,
  );
  const h = new Host(root, m.provider, options);
  assert.equal(h.view().source, options.promptText);
  assert.equal(h.view().human, true);
  const audio = await readFile("assets/audio/four.wav");
  while (h.status !== "finished") {
    const view = h.view();
    if (view.role === "recognize") assert.equal(view.audioDialect, "普通话");
    await h.advance(view.address, { recording: audio });
    assert.notEqual(h.status, "error", h.error);
  }
  await saveFeedback(root, h.log.id, 0, "flower");
  await saveFeedback(root, h.log.id, 1, "egg");
  let log = await openArchive(root, h.log.id);
  assert.equal(log.prompt.text, options.promptText);
  assert.deepEqual(
    log.moves.map((m) => m.feedback),
    ["flower", "egg", undefined, undefined],
  );
  const list = await archives(root);
  assert.equal(list[0].flowers, 1);
  assert.equal(list[0].eggs, 1);
  await saveFeedback(root, h.log.id, 0);
  log = await openArchive(root, h.log.id);
  assert.equal(log.moves[0].feedback, undefined);
  await assert.rejects(saveFeedback(root, h.log.id, 4, "flower"), /Invalid feedback/);
  await assert.rejects(saveFeedback(root, h.log.id, 1, "other"), /Invalid feedback/);
});
