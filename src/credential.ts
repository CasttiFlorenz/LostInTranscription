import { parseEnv } from "node:util";

export function withCredential(content: string, input: unknown): string {
  if (typeof input !== "string") throw Error("Paste a Model Studio API key.");
  const key = input.trim();
  if (key.startsWith("sk-sp-"))
    throw Error("Subscription keys are unsupported. Use a standard workspace key.");
  if (!key || /\s/.test(key)) throw Error("Paste only the key without whitespace.");
  const name = "DASHSCOPE_API_KEY";
  const entry = [key, '"' + key + '"', "'" + key + "'"]
    .map((value) => name + "=" + value)
    .find((line) => parseEnv(line)[name] === key);
  if (!entry) throw Error("Cannot save this key. Copy it again from the console.");
  const pattern = /^[ \t]*(?:export[ \t]+)?DASHSCOPE_API_KEY[ \t]*=.*$/gm;
  return pattern.test(content)
    ? content.replace(pattern, () => entry)
    : content + (content.endsWith("\n") ? "" : "\n") + entry + "\n";
}
