import { build } from "esbuild";
import { mkdir, copyFile, rm } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { existsSync } from "node:fs";
const output = resolve("dist");
if (dirname(output) !== process.cwd()) throw Error("Invalid build directory");
await rm(output, { recursive: true, force: true });
await mkdir("dist/samples", { recursive: true });
for (const name of ["four", "ten"])
  await copyFile("assets/audio/" + name + ".wav", "dist/samples/" + name + ".wav");
for (const name of ["main", "preload"])
  await build({
    entryPoints: ["src/" + name + ".ts"],
    bundle: true,
    platform: "node",
    target: "node22",
    external: ["electron"],
    format: "cjs",
    outfile: "dist/" + name + ".cjs",
  });
await build({
  entryPoints: ["src/app.tsx"],
  bundle: true,
  platform: "browser",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "dist/app.js",
});
for (const name of ["style.css", "replay-motion.css", "sunset.css", "sunset.png", "studio.png"])
  await copyFile("src/" + name, "dist/" + name);
await copyFile("src/index.html", "dist/index.html");
if (existsSync(".env.example")) await copyFile(".env.example", "dist/environment.template");
for (const name of ["react", "react-dom", "opencc-js"]) {
  await mkdir("dist/licenses/" + name, { recursive: true });
  await copyFile("node_modules/" + name + "/LICENSE", "dist/licenses/" + name + "/LICENSE");
}
await copyFile(
  "node_modules/opencc-js/THIRD_PARTY_LICENSES.md",
  "dist/licenses/opencc-js/THIRD_PARTY_LICENSES.md",
);
