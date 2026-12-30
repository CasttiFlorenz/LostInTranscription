import { contextBridge, ipcRenderer } from "electron";
const commands = [
  "localStatus",
  "settings",
  "captureHashes",
  "saveSettings",
  "start",
  "advance",
  "pause",
  "resume",
  "cancel",
  "exit",
  "list",
  "deleteArchive",
  "open",
  "audio",
  "feedback",
];
contextBridge.exposeInMainWorld(
  "game",
  Object.fromEntries(
    commands.map((name) => [name, (arg?: unknown) => ipcRenderer.invoke("lit:" + name, arg)]),
  ),
);
