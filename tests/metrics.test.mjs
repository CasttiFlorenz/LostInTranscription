import test from "node:test";
import assert from "node:assert/strict";
import { measureRelay, summarize } from "../src/metrics.ts";
function game(text, a, b) {
  return measureRelay({
    mode: "cloud",
    prompt: { text },
    moves: [
      { seat: { dialect: "粤语" } },
      { text: a },
      { seat: { dialect: "普通话" } },
      { text: b },
    ],
  });
}
test("carried errors count once after normalization", () => {
  const s = summarize([game("大锤八十，小锤四十。", "大錘八十小錘三十", "大锤八十小锤三十。")]);
  assert.deepEqual(s, { round: "6.3%", final: "12.5%", retained: "0.0%" });
});
test("exclude demos and update totals after deletion", () => {
  const a = game("甲", "甲乙丙", "甲"),
    b = game("乙", "乙", "甲");
  const demo = { ...b, mode: "offline-demo" };
  assert.deepEqual(summarize([a, b, demo]), { round: "83.3%", final: "50.0%", retained: "50.0%" });
  assert.equal(summarize([a, demo]).retained, "100.0%");
  assert.equal(summarize([demo]).final, "—");
});
