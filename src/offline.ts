import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Bailian, paths, wavRate } from "./bailian.ts";

// This provider only listens on an ephemeral loopback port. No environment credentials are read.
export async function offlineProvider(samples: string) {
  const four = await readFile(join(samples, "four.wav")),
    ten = await readFile(join(samples, "ten.wav"));
  const events: { path: string; auth: boolean; bytes?: Buffer }[] = [];
  const fault = { path: "", status: 200, empty: false, delay: 0 };
  const server = createServer(async (req, res) => {
    const path = req.url || "";
    const event: { path: string; auth: boolean; bytes?: Buffer } = {
      path,
      auth: !!req.headers.authorization,
    };
    events.push(event);
    const json = (value: unknown) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(value));
    };
    try {
      if (path === fault.path) {
        if (fault.delay) await new Promise((r) => setTimeout(r, fault.delay));
        if (fault.status !== 200) {
          res.writeHead(fault.status).end();
          return;
        }
        if (fault.empty) {
          json({ output: { text: "" } });
          return;
        }
      }
      if (path === "/four.wav" || path === "/ten.wav") {
        res.setHeader("content-type", "audio/wav");
        res.end(path === "/four.wav" ? four : ten);
        return;
      }
      if (req.method !== "POST" || req.headers.authorization !== "Bearer offline-test") {
        res.writeHead(401).end();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString());
      if (path === paths.tts) {
        json({
          output: {
            audio: {
              url: origin + (payload.input.text.includes("一百六") ? "/ten.wav" : "/four.wav"),
            },
          },
        });
        return;
      }
      if (path === paths.asr) {
        const data = payload.input.messages.at(-1).content[0].input_audio.data;
        const bytes = Buffer.from(data.split(",")[1], "base64");
        wavRate(bytes);
        event.bytes = bytes;
        json({
          output: {
            text: bytes.equals(ten) ? "宫廷玉液酒，一百六一杯。" : "宫廷玉液酒，一百八一杯。",
          },
        });
        return;
      }
      res.writeHead(404).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  await new Promise<void>((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const provider = new Bailian(
    {
      base: origin,
      key: "offline-test",
      ttsModel: "qwen-audio-3.1-tts-flash",
      asrModel: "qwen-audio-3.1-asr-flash",
      voices: { 粤语: "example", 川渝话: "example", 普通话: "example" },
    },
    origin,
  );
  return {
    origin,
    provider,
    events,
    fault,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
