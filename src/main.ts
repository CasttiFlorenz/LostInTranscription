import { dialectLabel } from "./dialects.ts";
import { inspect, ensure } from "./services";
import { app, BrowserWindow, ipcMain, session } from "electron";
import { join, dirname } from "node:path";
import { readFile, writeFile, mkdir, rename, rm, realpath } from "node:fs/promises";

import { randomInt, randomUUID, createHash } from "node:crypto";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { Bailian } from "./bailian.ts";
import { Host, archives, openArchive, saveFeedback } from "./host.ts";
import type { Address, Options, Submission } from "./host.ts";
import { withCredential } from "./credential.ts";
import { backendOptions } from "./options.ts";
import type { BackendOptions } from "./options.ts";
import { serviceBase } from "./region.ts";
import { offlineProvider } from "./offline.ts";
import { dialects } from "./lineup.ts";

import { LocalSpeech } from "./local.ts";
import { localDialects } from "./provider.ts";

const demo = process.argv.includes("--offline-demo");
const acceptance = process.argv.includes("--acceptance");
const lab = acceptance && demo;
if (acceptance && process.env.LIT_TEST_DATA) app.setPath("userData", process.env.LIT_TEST_DATA);
if (lab) {
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
  app.commandLine.appendSwitch("remote-debugging-port", "19347");
}
let host: Host | undefined,
  win: BrowserWindow,
  mock: Awaited<ReturnType<typeof offlineProvider>> | undefined;
let env: Record<string, string | undefined> = {};
const configPath =
  process.env.LIT_ENV_FILE ||
  join(app.isPackaged ? require("node:path").dirname(process.execPath) : app.getAppPath(), ".env");
async function loadConfig() {
  let file = {};
  try {
    file = parseEnv(await readFile(configPath, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  env = { ...process.env, ...file };
}
const page = pathToFileURL(join(__dirname, "index.html")).href;
const defaults = {
  localLanguageMode: "auto" as "auto" | "known",
  presetVersion: 0,
  volume: 80,
  music: 24,
  effects: 60,
  subtitles: true,
  pools: {} as Record<string, string[]>,
  pool: [...dialects],
  backend: "cloud",
  cloud: {} as Partial<BackendOptions>,
};
let settings = { ...defaults };
const store = () => join(app.getPath("userData"), "games");
// A game keeps its provider even if preferences change during play.
function provider() {
  if (demo) return mock!.provider;
  if (settings.backend === "local") {
    if (
      !settings.pool.length ||
      new Set(settings.pool).size !== settings.pool.length ||
      settings.pool.some((d) => !localDialects.includes(d))
    )
      throw new Error("Select Mandarin, Cantonese or Sichuanese and save local settings.");
    return new LocalSpeech(
      env.LOCAL_TTS_BASE_URL || "http://127.0.0.1:8011",
      env.LOCAL_ASR_BASE_URL || "http://127.0.0.1:8012",
      Number(env.LOCAL_TIMEOUT_MS || "510000"),
      undefined,
      settings.localLanguageMode,
    );
  }
  const key = env.DASHSCOPE_API_KEY || "";
  if (!key || key.startsWith("sk-sp-")) throw Error("Enter a standard Model Studio key.");
  const options = backendOptions(env, settings.cloud);
  if (
    options.BAILIAN_TTS_MODEL !== "qwen-audio-3.1-tts-flash" &&
    settings.pool.some((d) => !dialects.slice(0, 3).includes(d))
  )
    throw Error("Additional dialects require the 3.1 Flash preset.");
  const missing = settings.pool.filter((d) =>
    d === "粤语"
      ? !options.BAILIAN_VOICE_YUE
      : d === "川渝话"
        ? !options.BAILIAN_VOICE_CHUAN
        : false,
  );
  if (missing.length)
    throw Error("Set voice IDs for " + missing.map(dialectLabel).join(", ") + " before starting.");
  return new Bailian({
    key,
    base: serviceBase(options.BAILIAN_REGION, options.BAILIAN_WORKSPACE_ID),
    asrModel: options.BAILIAN_ASR_MODEL || "qwen-audio-3.1-asr-flash",
    ttsModel: options.BAILIAN_TTS_MODEL || "qwen-audio-3.1-tts-flash",
    voices: {
      普通话: options.BAILIAN_VOICE_ZH || "longanhuan_v3.1",
      粤语: options.BAILIAN_VOICE_YUE || "",
      川渝话: options.BAILIAN_VOICE_CHUAN || "",
    },
  });
}
function register() {
  const methods: Record<string, (arg: any) => unknown> = {
    localStatus: async (start) => {
      if (demo) return ["Demo", "Demo"];
      await loadConfig();
      return start === true ? ensure(env) : inspect(env);
    },
    settings: () => ({
      settings: { ...settings, cloud: backendOptions(env, settings.cloud) },
      demo,
      configured: !!env.DASHSCOPE_API_KEY,
    }),
    saveSettings: async (arg) => {
      const next = { ...settings, ...arg };
      delete next.key;
      if (
        !Array.isArray(next.pool) ||
        !next.pool.length ||
        new Set(next.pool).size !== next.pool.length ||
        next.pool.some((d: any) => !dialects.includes(d)) ||
        !["cloud", "local"].includes(next.backend)
      )
        throw Error("Invalid settings.");
      if (next.backend === "local" && next.pool.some((d: any) => !localDialects.includes(d)))
        throw new Error("Local mode supports Mandarin, Cantonese and Sichuanese only.");
      if (!["auto", "known"].includes(next.localLanguageMode))
        throw Error("Invalid recognition mode.");
      const cloud = backendOptions(env, next.cloud);
      for (const value of Object.values(cloud))
        if (
          typeof value !== "string" ||
          value.length > 180 ||
          value.startsWith("sk-") ||
          /[\r\n]/.test(value)
        )
          throw Error("Invalid model settings or voice ID.");
      serviceBase(cloud.BAILIAN_REGION, cloud.BAILIAN_WORKSPACE_ID);
      if (arg.key) {
        if (demo) throw Error("Start the regular app to configure cloud access.");
        let content = "";
        try {
          content = await readFile(configPath, "utf8");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        const nextFile = withCredential(content, arg.key);
        const temp = configPath + "." + randomUUID() + ".tmp";
        await writeFile(temp, nextFile, { mode: 0o600 });
        await rename(temp, configPath);
        await loadConfig();
      }
      const pools: Record<string, string[]> = {};
      for (const k of ["local", "cloud"]) {
        const saved = next.pools?.[k];
        if (Array.isArray(saved))
          pools[k] = [
            ...new Set<string>(
              saved.filter((d) => (k === "local" ? localDialects : dialects).includes(d)),
            ),
          ];
      }
      pools[next.backend] = next.pool;
      const updated = {
        presetVersion: 1,
        cloud,
        pools,
        music: Math.min(100, Math.max(0, Number(next.music))),
        volume: Math.min(100, Math.max(0, Number(next.volume))),
        effects: Math.min(100, Math.max(0, Number(next.effects))),
        localLanguageMode: next.localLanguageMode,
        subtitles: !!next.subtitles,
        pool: next.pool,
        backend: next.backend,
      };
      const target = join(app.getPath("userData"), "settings.json"),
        temp = target + randomUUID();
      await writeFile(temp, JSON.stringify(updated));
      await rename(temp, target);
      settings = updated;
      return settings;
    },
    start: async (
      arg: Pick<Options, "mixed" | "length" | "seed" | "shuffled" | "humanPosition" | "promptText">,
    ) => {
      if (!demo) await loadConfig();
      if (!demo && settings.backend === "local") {
        const states = await ensure(env);
        if (states.some((v) => v !== "Connected"))
          throw Error(
            "TTS: " + states[0] + ", ASR: " + states[1] + ". Check local services in AI settings.",
          );
      }
      const service = provider();
      const next = new Host(store(), service, {
        pool: settings.pool,
        length: arg.length,
        mixed: arg.mixed,
        shuffled: arg.shuffled === true,
        seed: lab ? (arg.seed ?? 1) : randomInt(0x7fffffff),
        humanPosition: arg.humanPosition,
        promptText: arg.promptText,
        mode: demo ? "offline-demo" : settings.backend === "local" ? "local" : "cloud",
        promptIndex: demo ? 0 : undefined,
      });
      host?.cancel();
      host = next;
      return host.view();
    },
    advance: ({ address, submission }: { address: Address; submission: Submission }) =>
      host?.advance(address, submission),
    pause: () => {
      host?.pause();
      return host?.view();
    },
    resume: () => {
      host?.resume();
      return host?.view();
    },
    cancel: () => {
      host?.cancel();
      host = undefined;
    },
    exit: () => win.close(),
    deleteArchive: async (id: string) => {
      await openArchive(store(), id);
      const root = await realpath(store()),
        target = await realpath(join(root, id));
      if (dirname(target) !== root || target !== join(root, id))
        throw Error("Invalid replay path.");
      await rm(target, { recursive: true });
      return archives(store());
    },
    list: () => archives(store()),
    open: (id: string) => openArchive(store(), id),
    feedback: async ({
      id,
      step,
      value,
    }: {
      id: string;
      step: number;
      value?: "flower" | "egg";
    }) => {
      const log = await saveFeedback(store(), id, step, value);
      if (host?.log.id === id) host.log = log;
      return log;
    },
    audio: async ({ id, file }: { id: string; file: string }) => {
      const log = host?.log.id === id ? host.log : await openArchive(store(), id);
      if (!log.moves.some((m) => m.audio === file) || !/^step-\d+-[0-9a-f-]+\.wav$/.test(file))
        throw Error("Recording not found.");
      return new Uint8Array(await readFile(join(store(), id, file)));
    },
  };
  if (lab)
    methods.captureHashes = () =>
      mock!.events
        .filter((e) => e.bytes)
        .map((e) => createHash("sha256").update(e.bytes!).digest("hex"));
  for (const [name, fn] of Object.entries(methods))
    ipcMain.handle("lit:" + name, (event, arg) => {
      if (event.senderFrame?.url !== page) throw Error("Untrusted page.");
      return fn(arg);
    });
}
app
  .whenReady()
  .then(async () => {
    await mkdir(app.getPath("userData"), { recursive: true });
    try {
      Object.assign(
        settings,
        JSON.parse(await readFile(join(app.getPath("userData"), "settings.json"), "utf8")),
      );
    } catch {}
    if (!["auto", "known"].includes(settings.localLanguageMode))
      settings.localLanguageMode = "auto";
    settings.pool = settings.pool.filter((d) => dialects.includes(d));
    if (!settings.pool.length) settings.pool = [...dialects];
    // Upgrade saved factory presets once, preserving custom models and voices.
    if (!settings.presetVersion && settings.cloud.BAILIAN_TTS_MODEL === "qwen-audio-3.0-tts-plus") {
      settings.cloud.BAILIAN_TTS_MODEL = "qwen-audio-3.1-tts-flash";
      if (settings.cloud.BAILIAN_VOICE_ZH === "longanhuan_v3.6")
        settings.cloud.BAILIAN_VOICE_ZH = "longanhuan_v3.1";
      settings.cloud.BAILIAN_VOICE_YUE ||= "longanhuan_v3.1";
      settings.cloud.BAILIAN_VOICE_CHUAN ||= "longanhuan_v3.1";
    }
    if (!settings.presetVersion && settings.cloud.BAILIAN_ASR_MODEL === "qwen-audio-3.0-asr-flash")
      settings.cloud.BAILIAN_ASR_MODEL = "qwen-audio-3.1-asr-flash";
    if (demo) mock = await offlineProvider(join(__dirname, "samples"));
    else await loadConfig();
    register();
    win = new BrowserWindow({
      width: 1280,
      height: 830,
      minWidth: 770,
      minHeight: 590,
      show: !acceptance,
      autoHideMenuBar: true,
      webPreferences: {
        // Render the hidden acceptance window even without a visible desktop.
        offscreen: lab,
        backgroundThrottling: !lab,
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e, url) => {
      if (url !== page) e.preventDefault();
    });
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) =>
      cb(
        wc === win.webContents &&
          permission === "media" &&
          details.requestingUrl.startsWith(page) &&
          "mediaTypes" in details &&
          !details.mediaTypes?.includes("video"),
      ),
    );
    await win.loadURL(page);
  })
  .catch((error) => {
    console.error(error.message);
    app.exit(1);
  });
app.on("window-all-closed", () => {
  host?.cancel();
  mock?.close();
  app.quit();
});
