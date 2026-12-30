import { createHash, randomUUID } from "node:crypto";
import { ExpiredAudioError, type SpeechProvider, type LanguageMode } from "./provider.ts";
import type { Dialect } from "./lineup.ts";
import { wavRate } from "./bailian.ts";

type LocalCode = "zh" | "yue" | "chuan";
type Reply = Record<string, any>;

function code(dialect?: Dialect): LocalCode {
  if (dialect === "普通话") return "zh";
  if (dialect === "粤语") return "yue";
  if (dialect === "川渝话") return "chuan";
  throw new Error("Local mode supports Mandarin, Cantonese and Sichuanese.");
}
function origin(value: string): string {
  const u = new URL(value);
  if (
    u.protocol !== "http:" ||
    u.hostname !== "127.0.0.1" ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    throw new Error("Local service URLs must use http://127.0.0.1:port.");
  return u.origin;
}
function hash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function digest(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new Error("Invalid audio hash from the local service.");
  return value;
}

export class LocalSpeech implements SpeechProvider {
  readonly languageMode: LanguageMode;
  get recognitionDialectSource(): "speaker" | undefined {
    return this.languageMode === "known" ? "speaker" : undefined;
  }
  private tts: string;
  private asr: string;
  private timeoutMs: number;
  private transport: typeof fetch;
  constructor(
    ttsBase = "http://127.0.0.1:8011",
    asrBase = "http://127.0.0.1:8012",
    timeoutMs = 510000,
    transport: typeof fetch = fetch,
    languageMode: LanguageMode = "auto",
  ) {
    if (!["auto", "known"].includes(languageMode)) throw new Error("Invalid recognition mode.");
    this.languageMode = languageMode;
    this.tts = origin(ttsBase);
    this.asr = origin(asrBase);
    this.timeoutMs = timeoutMs;
    this.transport = transport;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3600000)
      throw new Error("Local timeout must be a whole number between 1,000 and 3,600,000 ms.");
  }
  private async request(
    url: string,
    signal: AbortSignal,
    init: RequestInit = {},
    timeout = this.timeoutMs,
  ) {
    // The timeout covers both the request and the response body.
    const combined = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
    const response = await this.transport(url, {
      ...init,
      redirect: "error",
      signal: combined,
    });
    if (!response.ok) {
      // A deleted or evicted WAV must be synthesized again on retry.
      if (
        !init.method &&
        url.startsWith(this.tts + "/audio/") &&
        [404, 410].includes(response.status)
      )
        throw new ExpiredAudioError("Local audio expired. Retry to regenerate it.");
      const data = (await response.json().catch(() => ({}))) as Reply;
      const c = String(data.error?.code ?? "HTTP_ERROR");
      const id = typeof data.job_id === "string" ? data.job_id : "unknown";
      const messages: Record<string, string> = {
        GPU_BUSY: "GPU busy. Retry later. A cancelled job may still be running.",
        MODEL_UNAVAILABLE: "Model unavailable. Check /health and worker.log.",
        INVALID_INPUT: "Invalid input. Check the dialect, text length and request format.",
        INVALID_AUDIO: "Invalid audio. Record at least 0.2 seconds.",
        AUDIO_TOO_LONG: "Audio is too long or near the synthesis limit. Shorten the prompt.",
        GPU_OOM: "Out of GPU memory. Check GPU usage and job logs.",
        INFERENCE_TIMEOUT: "Inference timed out. The worker was stopped.",
        INFERENCE_FAILED: "Inference failed. See the job logs.",
      };
      throw new Error(
        `${messages[c] ?? "Local service request failed."} (HTTP ${response.status}, ${c}, job_id=${id})`,
      );
    }
    return response;
  }
  private async json(url: string, signal: AbortSignal, init: RequestInit) {
    const r = await this.request(url, signal, init);
    const data = (await r.json()) as Reply;
    if (data.ok !== true || data.status !== "succeeded")
      throw new Error("Local service did not report success.");
    return data;
  }
  async synthesize(text: string, dialect: Dialect, signal: AbortSignal) {
    const d = code(dialect);
    if (!text.trim() || [...text].length > 120)
      throw new Error("Local speech synthesis requires 1–120 characters.");
    const data = await this.json(this.tts + "/tts", signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_id: randomUUID(), dialect: d, text }),
    });
    if (
      typeof data.audio_url !== "string" ||
      !/^\/audio\/[a-f0-9]{32}\/output$/.test(data.audio_url)
    )
      throw new Error("Invalid audio path from local synthesis.");
    return JSON.stringify({
      url: new URL(data.audio_url, this.tts).href,
      sha256: digest(data.audio_sha256),
    });
  }
  async download(reference: string, signal: AbortSignal) {
    const ref = JSON.parse(reference) as { url: string; sha256: string };
    const u = new URL(ref.url);
    if (
      u.origin !== this.tts ||
      !/^\/audio\/[a-f0-9]{32}\/output$/.test(u.pathname) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw new Error("Invalid local audio URL.");
    const expected = digest(ref.sha256);
    const response = await this.request(u.href, signal, {}, 30000);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (hash(bytes) !== expected) throw new Error("Local synthesis audio hash mismatch.");
    wavRate(bytes);
    return bytes;
  }
  async recognize(bytes: Buffer, signal: AbortSignal, dialect?: Dialect) {
    const d = code(dialect);
    if (this.languageMode === "known") {
      const health = (await (await this.request(this.asr + "/health", signal)).json()) as Reply;
      if (!health.language_modes?.includes("known"))
        throw new Error(
          "Update and restart the local ASR service to recognize using the speaker's dialect.",
        );
    }
    wavRate(bytes);
    if (bytes.length > 8 * 1024 * 1024) throw new Error("Recording exceeds 8 MiB.");
    const u = new URL(this.asr + "/asr");
    u.searchParams.set("dialect", d);
    u.searchParams.set("language_mode", this.languageMode);
    u.searchParams.set("request_id", randomUUID());
    const data = await this.json(u.href, signal, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: new Uint8Array(bytes),
    });
    if (digest(data.input_audio_sha256) !== hash(bytes))
      throw new Error("Local ASR input hash mismatch.");
    if (typeof data.text_raw !== "string" || !data.text_raw.trim())
      throw new Error("Local ASR returned empty text. Check the recording or retry.");
    return data.text_raw; // Preserve the raw transcript, including whitespace, for replay and evaluation.
  }
}
