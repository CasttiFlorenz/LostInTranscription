import { test } from "node:test";
import assert from "node:assert/strict";
import { lineup, dialects } from "../src/lineup.ts";

test("seeded seats pair language and alternate roles without adjacent repeated rounds", () => {
  for (const pool of [dialects.slice(), dialects.slice(1)]) {
    for (const count of [4, 6, 8]) for (const mixed of [true, false]) for (let seed=1; seed<=200; seed++) {
      const seats = lineup(pool, count, mixed, seed);
      assert.deepEqual(seats, lineup(pool, count, mixed, seed));
      assert.equal(seats.length, count);
      assert.equal(seats.filter(s => s.human).length, Number(mixed));
      seats.forEach((s,i) => {
        assert.ok(pool.includes(s.dialect));
        assert.equal(s.role, i%2 ? "recognize" : "generate");
        if (i%2) assert.equal(s.dialect, seats[i-1].dialect);
        else if (i) assert.notEqual(s.dialect, seats[i-1].dialect);
      });
    }
  }
});

test("shuffled listeners can match or cross dialects without repeating successive speakers",()=>{
 const outcomes=new Set();
 for(let seed=1;seed<=100;seed++){
  const seats=lineup([...dialects],8,true,seed,true);
  for(let i=0;i<8;i+=2){outcomes.add(seats[i].dialect===seats[i+1].dialect);if(i)assert.notEqual(seats[i-2].dialect,seats[i].dialect)}
 }
 assert.equal(outcomes.size,2);
});
