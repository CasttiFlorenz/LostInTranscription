import test from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "node:util";
import { withCredential } from "../src/credential.ts";
test("standard credentials with punctuation survive saving and loading", () => {
  for (const key of ["sk-fake.a/b+c==", "sk-fake$&x", "sk-fake#example"]) {
    const saved = withCredential("REGION=local\nDASHSCOPE_API_KEY=old\n", key);
    assert.equal(parseEnv(saved).DASHSCOPE_API_KEY, key);
    assert.equal(parseEnv(saved).REGION, "local");
  }
  assert.throws(() => withCredential("", "sk-sp-example"), /Subscription/);
});
