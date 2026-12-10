import type {Dialect} from "./lineup.ts";

// Implementations share this contract. A local implementation may use a file handle
// as the synthesis reference and resolve it in download without making an HTTP call.
export interface SpeechProvider {
  synthesize(text:string,dialect:Dialect,signal:AbortSignal):Promise<string>;
  download(reference:string,signal:AbortSignal):Promise<Buffer>;
  recognize(audio:Buffer,signal:AbortSignal,dialect?:Dialect):Promise<string>;
}
export const localWeights={
  tts:"M5-TTS",
  asr:{"普通话":"Paraformer-zh","粤语":"Conformer-Yue","川渝话":"Paraformer-large-Chuan"}
} as const;
