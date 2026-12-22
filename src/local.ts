import {createHash, randomUUID} from "node:crypto";
import type {SpeechProvider, LanguageMode} from "./provider.ts";
import type {Dialect} from "./lineup.ts";
import {wavRate} from "./bailian.ts";

type LocalCode = "zh" | "yue" | "chuan";
type Reply = Record<string, any>;

function code(dialect?: Dialect): LocalCode {
  if(dialect === "普通话") return "zh";
  if(dialect === "粤语") return "yue";
  if(dialect === "川渝话") return "chuan";
  throw new Error("本地模式支持普通话、粤语和川渝话");
}
function origin(value: string): string {
  const u = new URL(value);
  if(u.protocol !== "http:" || u.hostname !== "127.0.0.1" ||
     u.username || u.password || u.pathname !== "/" || u.search || u.hash)
    throw new Error("本地服务地址须为 http://127.0.0.1:端口");
  return u.origin;
}
function hash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function digest(value: unknown): string {
  if(typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new Error("本地服务返回无效音频哈希");
  return value;
}

export class LocalSpeech implements SpeechProvider {
  readonly languageMode: LanguageMode;
  get recognitionDialectSource(): "speaker" | undefined { return this.languageMode === "known" ? "speaker" : undefined }
  private tts: string;
  private asr: string;
  private timeoutMs: number;
  private transport: typeof fetch;
  constructor(
    ttsBase = "http://127.0.0.1:8011",
    asrBase = "http://127.0.0.1:8012",
    timeoutMs = 510000,
    transport: typeof fetch = fetch,
    languageMode: LanguageMode = "auto"
  ) {
    if(!["auto","known"].includes(languageMode))throw new Error("识别方式无效");
    this.languageMode = languageMode;
    this.tts = origin(ttsBase);
    this.asr = origin(asrBase);
    this.timeoutMs = timeoutMs;
    this.transport = transport;
    if(!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3600000)
      throw new Error("本地超时须为 1000–3600000 毫秒的整数");
  }
  private async request(url: string, signal: AbortSignal,
                        init: RequestInit = {}, timeout = this.timeoutMs) {
    // 请求和读取响应体都受同一超时约束。
    const combined = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
    const response = await this.transport(url, {
      ...init, redirect: "error", signal: combined
    });
    if(!response.ok) {
      const data = await response.json().catch(() => ({})) as Reply;
      const c = String(data.error?.code ?? "HTTP_ERROR");
      const id = typeof data.job_id === "string" ? data.job_id : "无";
      const messages: Record<string,string> = {
        GPU_BUSY: "GPU 正忙，请稍后手动重试；之前取消的任务可能仍在执行",
        MODEL_UNAVAILABLE: "模型或环境未就绪，请检查 /health 和 worker.log",
        INVALID_INPUT: "输入参数无效，请核对方言、文本长度与请求格式",
        INVALID_AUDIO: "音频无效，须为有效且不少于 0.2 秒的录音",
        AUDIO_TOO_LONG: "音频超限或合成接近截断，请缩短内容",
        GPU_OOM: "显存不足，请检查 GPU 占用与任务日志",
        INFERENCE_TIMEOUT: "后端推理超时，子进程已终止",
        INFERENCE_FAILED: "模型推理失败，请查看任务日志"
      };
      throw new Error(`${messages[c] ?? "本地服务请求失败"}（HTTP ${response.status}，${c}，job_id=${id}）`);
    }
    return response;
  }
  private async json(url: string, signal: AbortSignal, init: RequestInit) {
    const r = await this.request(url, signal, init);
    const data = await r.json() as Reply;
    if(data.ok !== true || data.status !== "succeeded")
      throw new Error("本地服务没有返回成功结果");
    return data;
  }
  async synthesize(text: string, dialect: Dialect, signal: AbortSignal) {
    const d = code(dialect);
    if(!text.trim() || [...text].length > 120)
      throw new Error("本地合成文本须为 1–120 字符");
    const data = await this.json(this.tts + "/tts", signal, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({request_id: randomUUID(), dialect: d, text})
    });
    if(typeof data.audio_url !== "string" ||
       !/^\/audio\/[a-f0-9]{32}\/output$/.test(data.audio_url))
      throw new Error("本地合成返回无效音频路径");
    return JSON.stringify({url: new URL(data.audio_url, this.tts).href,
                           sha256: digest(data.audio_sha256)});
  }
  async download(reference: string, signal: AbortSignal) {
    const ref = JSON.parse(reference) as {url: string; sha256: string};
    const u = new URL(ref.url);
    if(u.origin !== this.tts || !/^\/audio\/[a-f0-9]{32}\/output$/.test(u.pathname) ||
       u.username || u.password || u.search || u.hash)
      throw new Error("本地音频地址无效");
    const expected = digest(ref.sha256);
    const response = await this.request(u.href, signal, {}, 30000);
    const bytes = Buffer.from(await response.arrayBuffer());
    if(hash(bytes) !== expected) throw new Error("本地合成音频哈希不一致");
    wavRate(bytes);
    return bytes;
  }
  async recognize(bytes: Buffer, signal: AbortSignal, dialect?: Dialect) {
    const d = code(dialect);
    if(this.languageMode === "known") {
      const health = await (await this.request(this.asr + "/health", signal)).json() as Reply;
      if(!health.language_modes?.includes("known"))throw new Error("请更新并重启本地 ASR 后端后使用按朗读方言识别");
    }
    wavRate(bytes);
    if(bytes.length > 8 * 1024 * 1024) throw new Error("录音超过 8 MiB");
    const u = new URL(this.asr + "/asr");
    u.searchParams.set("dialect", d);
    u.searchParams.set("language_mode", this.languageMode);
    u.searchParams.set("request_id", randomUUID());
    const data = await this.json(u.href, signal, {
      method: "POST", headers: {"Content-Type": "audio/wav"},
      body: new Uint8Array(bytes)
    });
    if(digest(data.input_audio_sha256) !== hash(bytes))
      throw new Error("本地 ASR 收到的音频哈希不一致");
    if(typeof data.text_raw !== "string" || !data.text_raw.trim())
      throw new Error("本地识别返回空文本，请检查音频或重试");
    return data.text_raw; // 仅检查非空，不 trim、不翻译、不修正原始转写。
  }
}
