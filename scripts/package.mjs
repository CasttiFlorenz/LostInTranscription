import { cp, mkdir, rename, writeFile, access, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
const dir = "release/LostInTranscription";
if (process.platform !== "win32") throw Error("Build the Windows package on Windows.");
// Electron may not fetch its runtime until the module is first loaded.
if (!existsSync("node_modules/electron/dist/electron.exe")) await import("electron");
await access("node_modules/electron/dist/electron.exe");
await mkdir(dir, { recursive: true });
await cp("node_modules/electron/dist", dir, { recursive: true });
await rename(join(dir, "electron.exe"), join(dir, "LostInTranscription.exe"));
const app = join(dir, "resources/app");
await mkdir(app, { recursive: true });
const packagedDist = resolve(app, "dist");
if (dirname(packagedDist) !== resolve(app)) throw Error("Invalid package directory");
await rm(packagedDist, { recursive: true, force: true });
await cp("dist", join(app, "dist"), { recursive: true });
await writeFile(
  join(app, "package.json"),
  JSON.stringify({ name: "lost-in-transcription", version: "0.1.0", main: "dist/main.cjs" }),
);
if (existsSync(".env.example")) await cp(".env.example", join(dir, ".env.example"));
await writeFile(
  join(dir, "Offline Demo.cmd"),
  '@echo off\r\nstart "" "%~dp0LostInTranscription.exe" --offline-demo\r\n',
);
await writeFile(
  "Play.cmd",
  '@echo off\r\nsetlocal\r\nset "LIT_ENV_FILE=%~dp0.env"\r\nstart "" "%~dp0release\\LostInTranscription\\LostInTranscription.exe"\r\n',
);
