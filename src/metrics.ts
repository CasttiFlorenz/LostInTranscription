import type { Archive } from "./host.ts";
import { transcriptDisplay } from "./transcript.ts";

function normalize(text: string) {
  return Array.from(
    transcriptDisplay(text.normalize("NFKC"))
      .toLowerCase()
      .replace(/[\p{P}\s]/gu, ""),
  );
}

// Compute character edit distance using only the previous row of the dynamic program.
function compare(reference: string, output: string) {
  const a = normalize(reference),
    b = normalize(output);
  const costs = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = costs[0];
    costs[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const previous = costs[j];
      costs[j] = a[i - 1] === b[j - 1] ? diagonal : 1 + Math.min(previous, costs[j - 1], diagonal);
      diagonal = previous;
    }
  }
  return { chars: a.length, errors: costs[b.length] };
}

export function measureRelay(log: Pick<Archive, "mode" | "prompt" | "moves">) {
  let source = log.prompt.text;
  const rounds = { chars: 0, errors: 0 };
  for (let i = 0; i + 1 < log.moves.length; i += 2) {
    const speaker = log.moves[i];
    const output = log.moves[i + 1].text ?? "";
    const score = compare(speaker.source ?? source, output);
    if (score.chars) {
      rounds.chars += score.chars;
      rounds.errors += score.errors;
    }
    source = output;
  }
  return { mode: log.mode, rounds, final: compare(log.prompt.text, source) };
}

export type RelayMetrics = ReturnType<typeof measureRelay>;

// Weight CER by reference length and relay success by game count.
export function summarize(games: RelayMetrics[]) {
  let edits = 0,
    chars = 0,
    finalEdits = 0,
    finalChars = 0,
    exact = 0,
    count = 0;
  for (const game of games) {
    if (game.mode === "offline-demo" || !game.final.chars) continue;
    edits += game.rounds.errors;
    chars += game.rounds.chars;
    finalEdits += game.final.errors;
    finalChars += game.final.chars;
    if (!game.final.errors) exact++;
    count++;
  }
  const rate = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
  return {
    round: rate(edits, chars),
    final: rate(finalEdits, finalChars),
    retained: rate(exact, count),
  };
}
