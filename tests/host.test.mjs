import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host, openArchive } from "../src/host.ts";
import { judge, prompts } from "../src/judge.ts";
import { offlineProvider } from "../src/offline.ts";
import { paths } from "../src/bailian.ts";

test("judge accepts dialect equivalents and attributes propagated error once", () => {
  const results = judge(prompts[0], [
    "宮廷玉液酒，180一杯。",
    "宫廷玉液酒，一百六一杯。",
    "宫廷玉液酒，一百六一杯。",
  ]);
  assert.equal(results[0].retained, 4);
  assert.equal(results[1].retained, 3);
  assert.equal(results[2].faithful, 4);
  assert.deepEqual(
    results.map((r) => r.facts.filter((f) => f.firstChange).length),
    [0, 1, 0],
  );
});
test("host commits exact audio, handles every seat and archives offline", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-games-")),
    m = await offlineProvider("assets/audio");
  t.after(m.close);
  const audio = await readFile("assets/audio/ten.wav");
  const roles = new Set();
  for (const count of [4, 6, 8])
    for (const mixed of [false, true])
      for (const seed of [1, 1000, 2000]) {
        const h = new Host(root, m.provider, {
          length: count,
          mixed,
          seed,
          mode: "demo",
          promptIndex: 0,
          pool: ["粤语", "普通话", "川渝话"],
        });
        while (h.status !== "finished") {
          const v = h.view();
          assert.equal(v.archive, undefined);
          if (v.human) roles.add(v.role);
          const before = m.events.length;
          await Promise.all([
            h.advance(v.address, { recording: audio, transcript: "宫廷玉液酒，一百六一杯。" }),
            h.advance(v.address),
          ]);
          assert.equal(h.index, v.address.step + 1);
          if (v.human && v.role === "generate") {
            const saved = await readFile(join(h.directory, h.log.moves.at(-1).audio));
            assert.deepEqual(saved, audio);
            assert.equal(m.events.length, before);
          }
          await h.advance(v.address);
          assert.equal(h.index, v.address.step + 1);
        }
        assert.deepEqual(await openArchive(root, h.log.id), h.log);
      }
  assert.deepEqual(roles, new Set(["generate", "recognize"]));
});
test("failed downloads resume without any text model call, pause and cancellation discard late results", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lit-retry-")),
    m = await offlineProvider("assets/audio");
  t.after(m.close);
  const h = new Host(root, m.provider, {
    length: 4,
    mixed: false,
    seed: 1,
    mode: "demo",
    promptIndex: 0,
    pool: ["粤语", "普通话"],
  });
  Object.assign(m.fault, { path: "/four.wav", status: 410 });
  await h.advance(h.address);
  assert.equal(h.status, "error");
  Object.assign(m.fault, { path: "", status: 200 });
  await h.advance(h.address);
  assert.equal(h.index, 1);
  assert.equal(m.events.filter((e) => e.path.includes("chat/completions")).length, 0);
  assert.equal(m.events.filter((e) => e.path === paths.tts).length, 2);
  Object.assign(m.fault, { path: paths.asr, delay: 80 });
  const waiting = h.advance(h.address);
  h.pause();
  await waiting;
  assert.equal(h.status, "paused");
  assert.equal(h.index, 1);
  h.resume();
  const late = h.advance(h.address);
  h.cancel();
  await late;
  assert.equal(h.index, 1);
  assert.equal(h.status, "cancelled");
});

test("each prompt retains its own facts", () => {
  for (const prompt of prompts)
    assert.equal(judge(prompt, [prompt.text])[0].retained, prompt.facts.length);
});
test("rejects out-of-range prompts before starting the game", () => {
  assert.throws(
    () =>
      new Host(
        ".",
        {},
        {
          length: 4,
          mixed: false,
          seed: 1,
          mode: "demo",
          pool: ["普通话"],
          promptIndex: prompts.length,
        },
      ),
    /Invalid prompt selection/,
  );
});
