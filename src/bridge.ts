import { type RelayMetrics } from "./metrics";
import type { Dialect, HumanPosition } from "./lineup";
import type { Host, Archive, Submission, Feedback } from "./host";
import type { BackendOptions } from "./options";
// Renderer contract for the commands exposed by preload.ts. No Node APIs cross this boundary.
export type View = ReturnType<Host["view"]>;
export type Settings = {
  localLanguageMode?: "auto" | "known";
  pools?: Record<string, Dialect[]>;
  cloud: BackendOptions;
  volume: number;
  effects: number;
  music: number;
  subtitles: boolean;
  pool: Dialect[];
  backend: string;
};
export type RecordInfo = {
  metrics: RelayMetrics;
  id: string;
  date: string;
  title: string;
  length: number;
  flowers?: number;
  eggs?: number;
};
declare global {
  interface Window {
    game: {
      localStatus(start: boolean): Promise<string[]>;
      settings(): Promise<{ settings: Settings; demo: boolean; configured: boolean }>;
      saveSettings(s: Settings & { key?: string }): Promise<Settings>;
      start(o: {
        length: number;
        mixed: boolean;
        shuffled: boolean;
        humanPosition?: HumanPosition;
        promptText?: string;
      }): Promise<View>;
      advance(o: { address: View["address"]; submission: Submission }): Promise<View>;
      pause(): Promise<View>;
      resume(): Promise<View>;
      cancel(): Promise<void>;
      exit(): Promise<void>;
      feedback(o: { id: string; step: number; value?: Feedback }): Promise<Archive>;
      deleteArchive(id: string): Promise<RecordInfo[]>;
      list(): Promise<RecordInfo[]>;
      open(id: string): Promise<Archive>;
      audio(o: { id: string; file: string }): Promise<Uint8Array>;
    };
  }
}
export const api = window.game;
