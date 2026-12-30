export const dialects = [
  "普通话",
  "粤语",
  "川渝话",
  "上海话",
  "重庆话",
  "陕西话",
  "云南话",
  "宁波话",
  "甘肃话",
] as const;
export type Dialect = (typeof dialects)[number];
export type Seat = {
  index: number;
  dialect: Dialect;
  role: "generate" | "recognize";
  human: boolean;
};

export type HumanPosition = "random" | "first" | "listen" | "later";
export function lineup(
  pool: Dialect[],
  length: number,
  mixed: boolean,
  seed: number,
  shuffled = false,
  position: HumanPosition = "random",
): Seat[] {
  const allowed = [...new Set(pool)];
  if (
    ![4, 6, 8].includes(length) ||
    !allowed.length ||
    allowed.some((d) => !dialects.includes(d)) ||
    !["random", "first", "listen", "later"].includes(position)
  ) {
    throw new Error("Choose at least one dialect, a valid player position and 4, 6 or 8 turns.");
  }
  // Keep the seeded sequence stable so replays and evaluation runs agree.
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  }
  const human = !mixed
    ? -1
    : position === "first"
      ? 0
      : position === "listen"
        ? 1
        : position === "later"
          ? 2 + random(length - 2)
          : random(length);
  const seats: Seat[] = [];
  // Draw speakers without replacement. Avoid repeats across bag boundaries.
  let bag: Dialect[] = [];
  while (seats.length < length) {
    if (!bag.length) bag = [...allowed];
    const choices = allowed.length === 1 ? bag : bag.filter((d) => d !== seats.at(-2)?.dialect);
    const dialect = choices[random(choices.length)];
    bag.splice(bag.indexOf(dialect), 1);
    for (const role of ["generate", "recognize"] as const) {
      seats.push({
        index: seats.length,
        dialect: shuffled && role === "recognize" ? allowed[random(allowed.length)] : dialect,
        role,
        human: seats.length === human,
      });
    }
  }
  return seats;
}

export const dialectHints = {
  普通话: "zh",
  粤语: "zh-yue",
  川渝话: "zh-sc",
  上海话: "zh-sh",
  重庆话: "zh-cq",
  陕西话: "zh-sx",
  云南话: "zh-yn",
  宁波话: "zh-nb",
  甘肃话: "zh-gs",
} as const;
