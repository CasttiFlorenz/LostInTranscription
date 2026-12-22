import type {Dialect} from "./lineup.ts";

// A synthesis reference is opaque to Host and resolved by the provider's download.
export type LanguageMode = "auto" | "known";
export interface SpeechProvider {
  readonly languageMode?: LanguageMode;
  readonly recognitionDialectSource?: "speaker";
  synthesize(text:string,dialect:Dialect,signal:AbortSignal):Promise<string>;
  download(reference:string,signal:AbortSignal):Promise<Buffer>;
  recognize(audio:Buffer,signal:AbortSignal,dialect?:Dialect):Promise<string>;
}
export const localDialects: Dialect[] = ["普通话", "粤语", "川渝话"];
