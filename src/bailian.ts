import { serviceError } from "./service-error.ts";
import { Buffer } from "node:buffer";
import { dialectHints } from "./lineup.ts";
import type { Dialect } from "./lineup.ts";

export interface CloudConfig {
  base: string;
  key: string;
  asrModel: string;
  ttsModel: string;
  voices: Partial<Record<Dialect, string>>;
}

export const paths = {
  tts: "/api/v1/services/audio/tts/SpeechSynthesizer",
  asr: "/api/v1/services/aigc/multimodal-generation/generation",
};

export function textValue(value: unknown, stage: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(stage + " returned empty text.");
  return value.trim();
}

export function wavRate(bytes: Buffer): number {
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE")
    throw new Error("Invalid audio. Record a new WAV file.");
  let rate = 0,
    hasData = false;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = bytes.readUInt32LE(offset + 4),
      start = offset + 8;
    if (start + size > bytes.length) throw new Error("Incomplete WAV download.");
    const tag = bytes.toString("ascii", offset, offset + 4);
    if (tag === "fmt " && size >= 16) rate = bytes.readUInt32LE(start + 4);
    if (tag === "data" && size > 0) hasData = true;
    offset = start + size + (size % 2);
  }
  if (!rate || !hasData) throw new Error("Missing WAV sample rate or audio data.");
  return rate;
}

// DashScope can finalize the HTTP body while retaining its streaming PCM length markers.
export function finalizeWav(bytes: Buffer) {
  if (
    bytes.length > 44 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 16) === "WAVEfmt " &&
    bytes.readUInt32LE(4) === 0x7fffffbf &&
    bytes.readUInt32LE(16) === 16 &&
    bytes.readUInt16LE(20) === 1 &&
    bytes.toString("ascii", 36, 40) === "data" &&
    bytes.readUInt32LE(40) === 0x7fffff9b
  ) {
    const frame = bytes.readUInt16LE(32),
      length = bytes.length - 44;
    if (!frame || length % frame !== 0) throw new Error("Incomplete PCM frame.");
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.writeUInt32LE(length, 40);
  }
  wavRate(bytes);
  return bytes;
}

export class Bailian {
  config: CloudConfig;
  offlineOrigin?: string;
  timeoutMs: number;
  transport: typeof fetch;
  constructor(
    config: CloudConfig,
    offlineOrigin?: string,
    timeoutMs = 60000,
    transport: typeof fetch = fetch,
  ) {
    this.transport = transport;
    this.config = config;
    this.offlineOrigin = offlineOrigin;
    this.timeoutMs = timeoutMs;
    if (offlineOrigin && new URL(offlineOrigin).hostname !== "127.0.0.1")
      throw new Error("The demo server must use loopback.");
  }
  private async request(url: string, signal: AbortSignal, body?: unknown) {
    const target = new URL(url);
    if (this.offlineOrigin ? target.origin !== this.offlineOrigin : target.protocol !== "https:")
      throw new Error("Blocked network destination.");
    if (body !== undefined && target.origin !== new URL(this.config.base).origin)
      throw new Error("Model endpoint mismatch.");
    const headers: Record<string, string> = {};
    // Never forward workspace credentials to a signed audio URL.
    if (body !== undefined) {
      if (!this.config.key || this.config.key.startsWith("sk-sp-"))
        throw new Error("Configure a standard workspace API key.");
      headers.Authorization = "Bearer " + this.config.key;
      headers["Content-Type"] = "application/json";
    }
    if (body !== undefined && target.pathname === paths.asr) headers["X-DashScope-SSE"] = "disable";
    const response = await this.transport(target, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
    }).catch((error) => {
      if (error.name === "TimeoutError")
        throw new DOMException("Request timed out. Please retry.", "TimeoutError");
      throw error;
    });
    if (!response.ok) {
      const stage =
        body === undefined
          ? "Audio download"
          : target.pathname === paths.tts
            ? "Speech synthesis"
            : "Speech recognition";
      throw await serviceError(response, stage);
    }
    return response;
  }
  private async json(path: string, body: unknown, signal: AbortSignal) {
    const response = await this.request(this.config.base + path, signal, body);
    return response.json();
  }
  async synthesize(text: string, dialect: Dialect, signal: AbortSignal) {
    const flash = this.config.ttsModel === "qwen-audio-3.1-tts-flash";
    const voice = this.config.voices[dialect] || (flash ? "longanlingxin_v3.1" : "");
    if (!voice) throw new Error("Select a voice for this dialect.");
    const result = await this.json(
      paths.tts,
      {
        model: this.config.ttsModel,
        input: {
          text,
          voice,
          format: "wav",
          sample_rate: 24000,
          ...(flash
            ? dialect === "普通话"
              ? {}
              : { language_hints: [dialectHints[dialect]] }
            : { instruction: "请用" + (dialect === "川渝话" ? "四川话" : dialect) + "自然朗读。" }),
        },
      },
      signal,
    );
    return textValue(result.output?.audio?.url, "Speech synthesis");
  }
  async download(url: string, signal: AbortSignal) {
    const target = new URL(url);
    if (!this.offlineOrigin && target.protocol === "http:") target.protocol = "https:";
    const response = await this.request(target.href, signal);
    const bytes = Buffer.from(await response.arrayBuffer());
    return finalizeWav(bytes);
  }
  async recognize(bytes: Buffer, signal: AbortSignal, dialect?: Dialect) {
    const result = await this.json(
      paths.asr,
      {
        model: this.config.asrModel,
        input: {
          messages: [
            ...(dialect
              ? [
                  {
                    role: "user",
                    content: [
                      { type: "input_text", text: "请按" + dialect + "听写接下来的录音。" },
                    ],
                  },
                ]
              : []),
            {
              role: "user",
              content: [
                {
                  type: "input_audio",
                  input_audio: { data: "data:audio/wav;base64," + bytes.toString("base64") },
                },
              ],
            },
          ],
        },
        parameters: { format: "wav", sample_rate: wavRate(bytes) },
      },
      signal,
    );
    return textValue(result.output?.text ?? result.output?.sentence?.text, "Speech recognition");
  }
}
