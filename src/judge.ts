import type { Fact, Prompt } from "./prompts.ts";
export { prompts, type Fact, type Prompt } from "./prompts.ts";

function extract(text: string, fact: Fact) {
  const normalized = text.normalize("NFKC").replace(/\s/g, "");
  // More specific expressions such as 不见 take precedence over 见.
  let value: string | null = null,
    longest = 0;
  for (const [canonical, forms] of Object.entries(fact.variants)) {
    for (const form of forms)
      if (form.length > longest && normalized.includes(form)) {
        value = canonical;
        longest = form.length;
      }
  }
  return value;
}
// Retention compares with the prompt. Fidelity compares only facts present in the previous turn.
export function judge(prompt: Prompt, transcripts: string[]) {
  let previous = prompt.facts.map((f) => f.expected as string | null);
  const changed = new Set<string>();
  return transcripts.map((text, index) => {
    const facts = prompt.facts.map((fact, i) => {
      const actual = extract(text, fact),
        retained = actual === fact.expected;
      const firstChange = !retained && !changed.has(fact.name);
      if (firstChange) changed.add(fact.name);
      return {
        name: fact.name,
        expected: fact.expected,
        previous: previous[i],
        actual,
        retained,
        firstChange,
      };
    });
    const measurable = facts.filter((f) => f.previous !== null);
    const faithful = measurable.filter((f) => f.actual === f.previous).length;
    previous = facts.map((f) => f.actual);
    return {
      round: index + 1,
      text,
      source: index ? transcripts[index - 1] : prompt.text,
      retained: facts.filter((f) => f.retained).length,
      total: facts.length,
      faithful,
      measurable: measurable.length,
      facts,
    };
  });
}
