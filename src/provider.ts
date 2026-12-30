import type { Dialect } from "./lineup.ts";

/** A retry must request new speech instead of downloading the same stale reference. */
export class ExpiredAudioError extends Error {
  readonly name = "ExpiredAudioError";
}

export type LanguageMode = "auto" | "known";
/** Providers own the synthesis reference format and resolve it on download. */
export interface SpeechProvider {
  readonly languageMode?: LanguageMode;
  readonly recognitionDialectSource?: "speaker";
  synthesize(text: string, dialect: Dialect, signal: AbortSignal): Promise<string>;
  download(reference: string, signal: AbortSignal): Promise<Buffer>;
  recognize(audio: Buffer, signal: AbortSignal, dialect?: Dialect): Promise<string>;
}
export const localDialects: Dialect[] = ["普通话", "粤语", "川渝话"];
