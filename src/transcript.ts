import { Converter } from "opencc-js/t2cn";

const toSimplified = Converter({ from: "t", to: "cn" });
// Conversion is for display and metrics only. Preserve the archived transcript.
export function transcriptDisplay(text: string, original = false) {
  return original ? text : toSimplified(text);
}
