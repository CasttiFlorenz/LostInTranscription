import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

type Env = Record<string, string | undefined>;
const services = ["tts", "asr"] as const;
const defaults = ["http://127.0.0.1:8011", "http://127.0.0.1:8012"];
export async function inspect(env: Env) {
  return Promise.all(
    services.map(async (kind, i) => {
      const base = env[i ? "LOCAL_ASR_BASE_URL" : "LOCAL_TTS_BASE_URL"] || defaults[i];
      if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(base)) return "Invalid address";
      try {
        const res = await fetch(new URL("/health", base), {
          signal: AbortSignal.timeout(1800),
          redirect: "error",
        });
        const data = (await res.json()) as { service: string; configured: boolean };
        if (!res.ok || data.service !== kind) return "Unexpected service";
        return data.configured ? "Connected" : "Missing model files";
      } catch {
        return "Disconnected";
      }
    }),
  );
}
// Share a startup attempt across concurrent health checks and game starts.
let pending: Promise<string[]> | undefined;
export function ensure(env: Env) {
  return (pending ??= launch(env).finally(() => {
    pending = undefined;
  }));
}
async function launch(env: Env) {
  let state = await inspect(env);
  if (state.every((x) => x === "Connected")) return state;
  const root = resolve(
    __dirname,
    process.versions.electron && __dirname.endsWith("resources\\app\\dist")
      ? "../../../../.."
      : "..",
  );
  const cwd = join(root, "backend", "relay_http");
  if (
    process.platform !== "win32" ||
    !existsSync(join(cwd, "start.sh")) ||
    !existsSync(join(root, "..", "model-workspace", "start.sh"))
  )
    return state;
  const start = state.map(
    (s, i) =>
      s === "Disconnected" &&
      (env[i ? "LOCAL_ASR_BASE_URL" : "LOCAL_TTS_BASE_URL"] || defaults[i]).replace(/\/$/, "") ===
        defaults[i],
  );
  if (!start.some(Boolean)) return state;
  const failed = new Set<number>();
  for (const [i, kind] of services.entries()) {
    if (!start[i]) continue;
    const child = spawn(
      "wsl.exe",
      [
        "-d",
        "Ubuntu-24.04",
        "-u",
        "relay",
        "--",
        "env",
        "RELAY_ROOT=/home/relay/lit",
        "MAMBA_ROOT_PREFIX=/opt/relay",
        "RELAY_GPU_WAIT=90",
        "RELAY_JOB_TIMEOUT=400",
        "/opt/mamba/bin/micromamba",
        "run",
        "-n",
        i ? "relay-asr" : "relay-m5",
        "bash",
        "start.sh",
        kind,
      ],
      { cwd, windowsHide: true, stdio: "ignore" },
    );
    child.on("error", () => failed.add(i));
    child.on("exit", () => failed.add(i));
    child.unref();
  }
  for (let n = 0; n < 36; n++) {
    await sleep(750);
    state = await inspect(env);
    if (state.every((v, i) => v !== "Disconnected" || !start[i] || failed.has(i))) break;
  }
  return state;
}
