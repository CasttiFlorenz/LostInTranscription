import { measureRelay } from "./metrics.ts";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ExpiredAudioError, type SpeechProvider } from "./provider.ts";
import { textValue, wavRate } from "./bailian.ts";
import { lineup } from "./lineup.ts";
import type { Seat, Dialect, HumanPosition } from "./lineup.ts";
import { judge, prompts } from "./judge.ts";
import type { Prompt } from "./judge.ts";

export interface Address {
  game: string;
  round: number;
  step: number;
}
export type Feedback = "flower" | "egg";
export interface Move extends Address {
  seat: Seat;
  source?: string;
  draft?: string;
  audio?: string;
  text?: string;
  ms: number;
  feedback?: Feedback;
}
export interface Archive {
  schema: 1;
  id: string;
  seed: number;
  started: string;
  mode: string;
  languageMode?: "auto" | "known";
  prompt: Prompt;
  seats: Seat[];
  moves: Move[];
  scores: ReturnType<typeof judge>;
}
export interface Options {
  pool: Dialect[];
  length: number;
  mixed: boolean;
  shuffled?: boolean;
  seed: number;
  mode: string;
  promptIndex?: number;
  humanPosition?: HumanPosition;
  promptText?: string;
}
type Status = "ready" | "running" | "paused" | "error" | "finished" | "cancelled";
export interface Submission {
  recording?: Uint8Array;
  transcript?: string;
}
async function atomic(path: string, data: string | Buffer) {
  const temp = path + "." + randomUUID() + ".tmp";
  await writeFile(temp, data);
  await rename(temp, path);
}
/** One game. Commit each move only after its provider and file operations succeed. */
export class Host {
  root: string;
  provider: SpeechProvider;
  log: Archive;
  status: Status = "ready";
  error = "";
  controller?: AbortController;
  // Local inference continues on the server during pause. Keep its result for this step.
  private readonly localSession = new AbortController();
  private active?: Promise<ReturnType<Host["view"]>>;
  // Reuse a valid synthesis URL after failed downloads to avoid a second charge.
  private cache: { url?: string; audio?: Buffer; text?: string } = {};
  constructor(root: string, provider: SpeechProvider, options: Options) {
    this.root = root;
    this.provider = provider;
    let prompt = prompts[options.promptIndex ?? (options.seed >>> 0) % prompts.length];
    if (options.promptText !== undefined) {
      if (
        !options.mixed ||
        options.humanPosition !== "first" ||
        typeof options.promptText !== "string" ||
        !options.promptText.trim() ||
        [...options.promptText].length > 120
      )
        throw new Error("Custom prompts require a human first speaker and 1–120 characters.");
      prompt = { text: options.promptText.trim(), facts: [] };
    }
    if (!prompt || typeof prompt.text !== "string") throw new Error("Invalid prompt selection.");
    this.log = {
      schema: 1,
      id: randomUUID(),
      started: new Date().toISOString(),
      seed: options.seed,
      mode: options.mode,
      ...(provider.languageMode ? { languageMode: provider.languageMode } : {}),
      prompt,
      seats: lineup(
        options.pool,
        options.length,
        options.mixed,
        options.seed,
        options.shuffled,
        options.humanPosition,
      ),
      moves: [],
      scores: [],
    };
  }
  get directory() {
    return join(this.root, this.log.id);
  }
  get index() {
    return this.log.moves.length;
  }
  get source() {
    return this.log.moves.at(-1)?.text ?? this.log.prompt.text;
  }
  get address(): Address {
    return { game: this.log.id, round: Math.floor(this.index / 2) + 1, step: this.index };
  }
  pause() {
    if (["ready", "running", "error"].includes(this.status)) {
      this.controller?.abort();
      this.status = "paused";
    }
  }
  resume() {
    if (this.status === "paused") this.status = this.error ? "error" : "ready";
  }
  cancel() {
    this.localSession.abort();
    this.controller?.abort();
    this.status = "cancelled";
  }
  // Only the public projection is sent to a player. The full archive opens at settlement.
  view() {
    const seat = this.log.seats[this.index];
    return {
      address: this.address,
      status: this.status,
      error: this.error,
      length: this.log.seats.length,
      role: seat?.role,
      human: seat?.human ?? false,
      dialect: seat?.dialect,
      audioDialect:
        seat?.role === "recognize" ? this.log.seats[this.index - 1]?.dialect : undefined,
      source: seat?.human && seat.role === "generate" ? this.source : undefined,
      recording:
        seat?.human && seat.role === "recognize" ? this.log.moves.at(-1)?.audio : undefined,
      archive: this.status === "finished" ? this.log : undefined,
    };
  }
  async advance(address: Address, submission: Submission = {}) {
    // An aborted provider may settle late. Drain it before starting a resumed call.
    if (this.active) {
      await this.active;
      return this.view();
    }
    const active = this.performAdvance(address, submission);
    this.active = active;
    try {
      return await active;
    } finally {
      if (this.active === active) this.active = undefined;
    }
  }
  private async performAdvance(address: Address, submission: Submission = {}) {
    if (
      address.game !== this.log.id ||
      address.step !== this.index ||
      address.round !== this.address.round ||
      !["ready", "error"].includes(this.status)
    )
      return this.view();
    const seat = this.log.seats[this.index],
      controller = new AbortController();
    this.controller = controller;
    const signal = controller.signal;
    const inference = this.log.mode === "local" ? this.localSession.signal : signal;
    this.status = "running";
    this.error = "";
    const start = performance.now(),
      cache = this.cache;
    const move: Move = { ...address, seat, ms: 0 };
    const valid = () => signal.throwIfAborted();
    try {
      await mkdir(this.directory, { recursive: true });
      valid();
      if (seat.role === "generate") {
        move.source = this.source;
        if (seat.human) {
          if (!submission.recording?.length) throw new Error("Record your voice first.");
          cache.audio = Buffer.from(submission.recording);
          wavRate(cache.audio);
        } else {
          if (!cache.url) {
            const url = await this.provider.synthesize(this.source, seat.dialect, inference);
            inference.throwIfAborted();
            cache.url = url;
            valid();
          }
          if (!cache.audio) {
            try {
              const bytes = await this.provider.download(cache.url, signal);
              valid();
              cache.audio = bytes;
            } catch (error) {
              if (!signal.aborted && error instanceof ExpiredAudioError) cache.url = undefined;
              throw error;
            }
          }
        }
        move.audio = "step-" + address.step + "-" + randomUUID() + ".wav";
        await atomic(join(this.directory, move.audio), cache.audio!);
        valid();
      } else if (seat.human) {
        move.text = textValue(submission.transcript, "Transcription");
      } else {
        const bytes = await readFile(join(this.directory, this.log.moves.at(-1)!.audio!));
        valid();
        if (!cache.text) {
          const text = await this.provider.recognize(
            bytes,
            inference,
            this.provider.recognitionDialectSource === "speaker"
              ? this.log.moves.at(-1)!.seat.dialect
              : seat.dialect,
          );
          inference.throwIfAborted();
          cache.text = text;
          valid();
        }
        move.text = cache.text;
      }
      move.ms = Math.round(performance.now() - start);
      const moves = [...this.log.moves, move],
        finished = moves.length === this.log.seats.length;
      const next = {
        ...this.log,
        moves,
        scores: finished
          ? judge(
              this.log.prompt,
              moves.flatMap((m) => (m.text ? [m.text] : [])),
            )
          : [],
      };
      if (finished) {
        await atomic(join(this.directory, "replay.json"), JSON.stringify(next, null, 2));
        valid();
      }
      this.log = next;
      this.cache = {};
      this.status = finished ? "finished" : "ready";
    } catch (error) {
      if (!signal.aborted) {
        this.status = "error";
        this.error = error instanceof Error ? error.message : "Could not complete this turn.";
      }
    }
    return this.view();
  }
}
export async function archives(root: string) {
  await mkdir(root, { recursive: true });
  const ids = await readdir(root);
  const records = await Promise.all(
    ids.map(async (id) => {
      try {
        const log = await openArchive(root, id);
        return {
          id,
          date: log.started,
          title: log.prompt.text,
          length: log.moves.length,
          metrics: measureRelay(log),
          flowers: log.moves.filter((m) => m.feedback === "flower").length,
          eggs: log.moves.filter((m) => m.feedback === "egg").length,
        };
      } catch {
        return null;
      }
    }),
  );
  return records.filter((r) => r !== null).sort((a, b) => b.date.localeCompare(a.date));
}
export async function openArchive(root: string, id: string): Promise<Archive> {
  if (!/^[a-f\d-]{36}$/i.test(id)) throw new Error("Invalid game ID.");
  const log = JSON.parse(await readFile(join(root, id, "replay.json"), "utf8")) as Archive;
  if (log.id !== id || log.schema !== 1 || log.moves.length !== log.seats.length)
    throw new Error("Incomplete replay.");
  return log;
}
export async function saveFeedback(root: string, id: string, step: number, feedback?: Feedback) {
  const log = await openArchive(root, id);
  if (
    !Number.isInteger(step) ||
    step < 0 ||
    step >= log.moves.length ||
    (feedback !== undefined && !["flower", "egg"].includes(feedback))
  )
    throw new Error("Invalid feedback.");
  if (feedback) log.moves[step].feedback = feedback;
  else delete log.moves[step].feedback;
  await atomic(join(root, id, "replay.json"), JSON.stringify(log, null, 2));
  return log;
}
