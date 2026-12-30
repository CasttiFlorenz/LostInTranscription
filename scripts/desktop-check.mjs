import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const data = await mkdtemp(join(tmpdir(), "dialect-desktop-"));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function launch() {
  const child = spawn(
    resolve("release/LostInTranscription/LostInTranscription.exe"),
    ["--offline-demo", "--acceptance"],
    { env: { ...process.env, LIT_TEST_DATA: data }, windowsHide: true, stdio: "ignore" },
  );
  let ws;
  try {
    for (let n = 0; n < 120; n++) {
      if (child.exitCode !== null) throw Error("Desktop exited " + child.exitCode);
      try {
        const targets = await (await fetch("http://127.0.0.1:19347/json/list")).json();
        const page = targets.find((t) => t.url.startsWith("file:"));
        if (page) {
          ws = new WebSocket(page.webSocketDebuggerUrl);
          break;
        }
      } catch {}
      await sleep(250);
    }
    assert.ok(ws, "Desktop debugging endpoint missing");
    await new Promise((ok, no) => {
      ws.onopen = ok;
      ws.onerror = no;
    });
    const pending = new Map();
    let seq = 0;
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    };
    async function command(method, params) {
      const id = ++seq,
        wait = new Promise((ok) => pending.set(id, ok));
      ws.send(JSON.stringify({ id, method, params }));
      // Hidden windows can stop producing frames on a locked Windows desktop.
      const timer = setTimeout(
        () => pending.get(id)?.({ error: { message: method + " timed out" } }),
        15000,
      );
      const reply = await wait;
      clearTimeout(timer);
      pending.delete(id);
      if (reply.error) throw Error(JSON.stringify(reply.error));
      return reply.result;
    }
    async function evaluate(expression) {
      const result = await command("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      });
      if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    async function until(expr) {
      for (let n = 0; n < 100; n++) {
        if (await evaluate(expr)) return;
        await sleep(150);
      }
      throw Error("Timeout: " + expr + " " + (await evaluate("document.body.innerText")));
    }
    async function click(label) {
      const expr =
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===" +
        JSON.stringify(label) +
        ")";
      await until("!!(" + expr + ")");
      await evaluate("(" + expr + ").click()");
    }
    await until("!!document.querySelector('#home button')");
    async function capture(name) {
      const offset = await evaluate(`(()=>{
      const el=document.querySelector('#turn .hold-talk, #turn .tuner, #replay .replay-track, #lobby .history-nav, #settings .page-title, #config .page-title, #library .page-title');
      if(!el) return 0;
      const r=el.getBoundingClientRect();
      return (r.left+r.right-innerWidth)/2;
    })()`);
      assert.ok(Math.abs(offset) < 1, name + " center offset: " + offset);
      console.log("Checked layout:", name);
      if (process.argv.includes("--no-screenshots")) return;
      const result = await command("Page.captureScreenshot", {
        format: "png",
        optimizeForSpeed: true,
      });
      await mkdir("dev-docs/verification/screens", { recursive: true });
      await writeFile(
        "dev-docs/verification/screens/" + name + ".png",
        Buffer.from(result.data, "base64"),
      );
    }
    async function reduceMotion(enabled = true) {
      await command("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: enabled ? "reduce" : "no-preference" }],
      });
      assert.equal(
        await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"),
        enabled,
      );
    }
    return {
      command,
      evaluate,
      click,
      until,
      capture,
      reduceMotion,
      async close() {
        ws.close();
        const done = new Promise((ok) => child.once("exit", ok));
        child.kill();
        await done;
        await sleep(250);
      },
    };
  } catch (e) {
    ws?.close();
    child.kill();
    throw e;
  }
}
async function assertRailCentered(ui, context) {
  const delta = await ui.evaluate(`(()=>{
   const handoff=document.querySelector('.handoff');
   const current=document.querySelector('.rail li.now');
   // A hidden Electron window can defer animation frames. Measure the settled geometry.
   for(const el of [handoff,current.querySelector('.node')]){
     el?.getAnimations().filter(a=>a instanceof CSSTransition).forEach(a=>a.finish());
   }
   const ring=handoff.firstElementChild.getBoundingClientRect();
   const node=current.querySelector('b').getBoundingClientRect();
   const label=current.querySelector('em').getBoundingClientRect();
   return {label:(label.left+label.right-node.left-node.right)/2,x:(ring.left+ring.right-node.left-node.right)/2,y:(ring.top+ring.bottom-node.top-node.bottom)/2};
 })()`);
  assert.ok(Math.abs(delta.label) < 0.5, context + " role label is off center");
  assert.ok(
    Math.abs(delta.x) < 0.25 && Math.abs(delta.y) < 0.25,
    `${context}: ring center offset (${delta.x}, ${delta.y}) CSS pixels`,
  );
}
async function checkReplayRail(ui, count) {
  assert.equal(await ui.evaluate("document.querySelectorAll('#replay .rail .node').length"), count);
  for (const index of [0, Math.floor(count / 2), count - 1, 0]) {
    await ui.evaluate(`document.querySelectorAll('.rail .node')[${index}].click()`);
    await ui.until(`document.querySelectorAll('.rail li')[${index}].matches('.now')`);
    await assertRailCentered(ui, `${count}-seat replay, node ${index + 1}`);
  }
}
async function checkRailPointerStates(ui) {
  await ui.command("DOM.enable", {});
  await ui.command("CSS.enable", {});
  const { root } = await ui.command("DOM.getDocument", {});
  const { nodeId } = await ui.command("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: ".rail .now button",
  });
  try {
    for (const forcedPseudoClasses of [["hover"], ["hover", "active"]]) {
      await ui.command("CSS.forcePseudoState", { nodeId, forcedPseudoClasses });
      await assertRailCentered(ui, `replay button ${forcedPseudoClasses.join("+")}`);
    }
  } finally {
    await ui.command("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  }
}
let ui = await launch();
try {
  await sleep(600);
  await ui.capture("home");
  assert.deepEqual(
    await ui.evaluate(
      "Array.from(document.querySelectorAll('#home nav button'),b=>b.textContent.trim())",
    ),
    ["Play", "AI setup", "Settings", "Quit"],
  );
  await ui.click("Play");
  await ui.click("History");
  await ui.until("!!document.querySelector('#library')");
  await sleep(300);
  await ui.capture("library");
  await ui.click("Back");
  await ui.until("!!document.querySelector('#lobby')");
  await ui.click("Back");
  await ui.until("!!document.querySelector('#home')");
  await ui.click("Settings");
  await sleep(300);
  await ui.capture("sound");
  await ui.click("Back");
  await ui.until("!!document.querySelector('#home')");
  await ui.click("AI setup");
  await ui.until("!!document.querySelector('.routing')");
  await ui.evaluate("document.querySelector('.routing').open=true");
  await ui.evaluate("document.querySelector('.routing').open=false");
  const switchMode = async (mode) => {
    await ui.evaluate(
      `(()=>{const s=document.querySelector('.console select');s.value='${mode}';s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
    );
    await ui.until(`document.querySelector('.console select').value==='${mode}'`);
  };
  const selected =
    "Array.from(document.querySelectorAll('.console input:checked'),el=>el.parentElement.textContent).join(',')";
  await sleep(300);
  await ui.capture("cloud");
  const cloud = await ui.evaluate(selected);
  await ui.evaluate("document.querySelector('input[type=password]').value='draft-only'");
  await switchMode("local");
  await ui.until("!!document.querySelector('.channels')");
  await sleep(320);
  await ui.capture("demo-models");
  await ui.evaluate("document.querySelector('.console input[type=checkbox]').click()");
  const local = await ui.evaluate(selected);
  await switchMode("cloud");
  assert.equal(await ui.evaluate(selected), cloud);
  assert.equal(
    await ui.evaluate("document.querySelector('input[type=password]').value"),
    "draft-only",
  );
  await ui.evaluate("document.querySelector('input[type=password]').value=''");
  await switchMode("local");
  assert.equal(await ui.evaluate(selected), local);
  await switchMode("cloud");
  await ui.evaluate("document.querySelector('.routing').open=true");
  await ui.click("Use 3.1 Flash dialect preset");
  await ui.capture("backend");
  await ui.click("Save configuration");
  await ui.until("!!document.querySelector('#home')");
  assert.equal(
    await ui.evaluate("window.game.settings().then(v=>v.settings.cloud.BAILIAN_VOICE_YUE)"),
    "longanhuan_v3.1",
  );
  await ui.command("Page.reload", {});
  await ui.until("!!document.querySelector('#home')");
  await ui.click("AI setup");
  await ui.until("!!document.querySelector('.routing')");
  await switchMode("local");
  assert.equal(await ui.evaluate(selected), local);
  await ui.click("Back");
  await ui.until("!!document.querySelector('#home')");
  assert.equal(await ui.evaluate("window.game.settings().then(v=>v.settings.backend)"), "cloud");
  await ui.click("Settings");
  assert.equal(await ui.evaluate("document.body.innerText.includes('Large text')"), false);
  await ui.click("Save settings");
  await ui.click("Play");
  await sleep(310);
  await ui.capture("lobby");
  await ui.evaluate("document.querySelector('input[type=radio]').click()");
  await ui.click("Start");
  await ui.until("!!document.querySelector('#turn button')");
  await sleep(400);
  await ui.capture("human");
  await ui.evaluate(
    "document.querySelector('.hold-talk').dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))",
  );
  await ui.until(
    "document.querySelector('.hold-talk')?.getAttribute('aria-label')==='Release to stop'",
  );
  await sleep(1200);
  await ui.evaluate(
    "document.querySelector('.hold-talk').dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}))",
  );
  await ui.until("!!document.querySelector('audio')");
  await ui.click("Submit recording");

  // The same mounted visualizer changes from listening to transmitting during AI handoff.
  await ui.until("document.querySelector('.signal-stage')?.dataset.receiving==='true'");
  await ui.evaluate("void (window.acceptanceWaiting=document.querySelector('.signal-stage'))");
  await ui.until("document.querySelector('.signal-stage')?.dataset.receiving==='false'");
  assert.equal(
    await ui.evaluate("window.acceptanceWaiting===document.querySelector('.signal-stage')"),
    true,
  );
  await ui.until("!!document.querySelector('#replay')");
  await ui.until("document.querySelector('audio')?.readyState>=1");
  await ui.until("document.querySelectorAll('.replay-track .wave:not(.played) i').length===88");
  await sleep(550);
  await ui.capture("replay");
  assert.ok(
    await ui.evaluate(
      "document.querySelector('.page-title').getBoundingClientRect().bottom < document.querySelector('.comparison').getBoundingClientRect().top",
    ),
    "replay title overlaps original text",
  );
  assert.ok(
    await ui.evaluate(
      "Math.abs(document.querySelector('.topline').getBoundingClientRect().top-document.querySelector('.gear').getBoundingClientRect().top)<12",
    ),
    "HUD alignment",
  );
  await checkReplayRail(ui, 4);
  await checkRailPointerStates(ui);
  await ui.until("document.querySelector('audio')?.readyState>=1");
  await ui.evaluate("document.querySelector('.transport .toggle').click()");
  await ui.until("Number(document.querySelector('.transport input').value)>0");
  await ui.evaluate("document.querySelector('.transport .rewind').click()");
  await ui.until(
    "document.querySelector('audio').paused && Number(document.querySelector('.transport input').value)===0",
  );

  const anchors =
    "[...document.querySelectorAll('#replay .comparison,#replay .feedback')].map(el=>el.getBoundingClientRect().top)";
  const originalAnchors = await ui.evaluate(anchors);
  assert.equal(originalAnchors.length, 2);
  await ui.evaluate("document.querySelectorAll('.node')[1].click()");
  await ui.until("!!document.querySelector('#detail') && !document.querySelector('audio')");
  const textAnchors = await ui.evaluate(anchors);
  originalAnchors.forEach((top, i) =>
    assert.ok(Math.abs(top - textAnchors[i]) < 2, "replay controls shifted when changing medium"),
  );
  await ui.evaluate("document.querySelectorAll('.node')[2].click()");
  await ui.until(
    "document.querySelector('audio')?.readyState>=1 && !document.querySelector('#detail')",
  );
  await ui.evaluate("document.querySelectorAll('.node')[0].click()");
  await ui.until(
    "document.querySelector('.rail li[aria-current=step]')===document.querySelector('.rail li') && document.querySelectorAll('audio').length===1 && document.querySelector('audio').readyState>=1",
  );
  const ids = await readdir(join(data, "games"));
  let played;
  for (const id of ids) {
    const log = JSON.parse(await readFile(join(data, "games", id, "replay.json")));
    if (log.seats.length === 4) played = log;
  }
  assert.ok(played?.moves[0].seat.human);
  const wav = await readFile(join(data, "games", played.id, played.moves[0].audio));
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.ok(wav.length > 4000);
  const { createHash } = await import("node:crypto");
  assert.ok(
    (await ui.evaluate("window.game.captureHashes()")).includes(
      createHash("sha256").update(wav).digest("hex"),
    ),
  );
  await ui.close();
  ui = await launch();
  await ui.reduceMotion();
  assert.equal(await ui.evaluate("window.game.settings().then(v=>v.settings.subtitles)"), true);
  await ui.click("Play");
  await ui.click("History");
  await ui.until("!!document.querySelector('.archive-list button')");
  await ui.evaluate("document.querySelector('.archive-list button').click()");
  await ui.until("!!document.querySelector('audio')");
  await ui.evaluate("document.querySelector('.gear').click()");
  await ui.click("Main menu");
  await ui.click("Play");
  await ui.evaluate("document.querySelectorAll('input[type=radio]')[1].click()");
  await ui.click("Start");
  await ui.until("!!document.querySelector('.signal-stage .equalizer i')");
  assert.equal(
    await ui.evaluate("getComputedStyle(document.querySelector('.equalizer i')).animationName"),
    "none",
  );
  await ui.until("!!document.querySelector('textarea') && !!document.querySelector('audio')");

  await ui.evaluate(
    "(()=>{const t=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'听日下昼四点见。');t.dispatchEvent(new Event('input',{bubbles:true}));})()",
  );
  await ui.evaluate("document.querySelector('.gear').click()");
  await ui.click("Settings");
  await ui.click("Save settings");
  await ui.click("Resume");
  assert.equal(await ui.evaluate("document.querySelector('textarea').value"), "听日下昼四点见。");
  await ui.click("Submit transcript");
  await ui.until("!!document.querySelector('#replay')");
  await ui.command("Emulation.setDeviceMetricsOverride", {
    width: 801,
    height: 600,
    deviceScaleFactor: 1.25,
    mobile: false,
  });
  try {
    await checkReplayRail(ui, 6);
    await ui.capture("compact");
  } finally {
    await ui.command("Emulation.clearDeviceMetricsOverride", {});
  }
  await ui.click("Play again");
  await ui.click("AI only");
  await ui.until(
    "document.querySelector('.choice button:nth-child(2)').getAttribute('aria-pressed')==='true'",
  );
  await ui.click("Shuffle");
  await ui.until(
    "document.querySelectorAll('.choice button')[3].getAttribute('aria-pressed')==='true'",
  );
  await ui.click("Match");
  await ui.evaluate("document.querySelectorAll('#lobby input[type=radio]')[2].click()");
  await ui.click("Start");
  await ui.until("!!document.querySelector('#replay')");
  await checkReplayRail(ui, 8);
  // Hold the offline host on an AI turn while the compositor draws the waiting screen.
  await ui.reduceMotion(false);
  await ui.click("Play again");
  await ui.click("Start");
  await ui.until("!!document.querySelector('.signal-stage')");
  assert.equal(await ui.evaluate("window.game.pause().then(view=>view.status)"), "paused");
  await assertRailCentered(ui, "active game");
  await sleep(250);
  await ui.capture("waiting");
  assert.ok(await ui.evaluate("!!document.querySelector('.signal-stage')"));
  await ui.command("Page.reload", {});
  await ui.until("!!document.querySelector('#home')");
  await ui.evaluate(
    "window.game.settings().then(v=>window.game.saveSettings({...v.settings,backend:'local',pool:['普通话']}))",
  );
  await ui.command("Page.reload", {});
  await ui.until("!!document.querySelector('#home')");
  await ui.click("Play");
  await ui.evaluate(
    "(()=>{const s=document.querySelector('[aria-label=Prompt]');s.value='custom';s.dispatchEvent(new Event('change',{bubbles:true}))})()",
  );
  assert.equal(
    await ui.evaluate(
      "[...document.querySelectorAll('button')].find(b=>b.textContent==='Start').disabled",
    ),
    true,
  );
  await ui.evaluate(
    "(()=>{const t=document.querySelector('[aria-label=\"My prompt\"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'明天下午三点在图书馆见。');t.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await ui.capture("custom-topic");
  await ui.click("Start");
  await ui.until("!!document.querySelector('.hold-talk')");
  assert.ok((await ui.evaluate("document.body.innerText")).includes("明天下午三点在图书馆见。"));
  await ui.evaluate(
    "document.querySelector('.hold-talk').dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))",
  );
  await ui.until(
    "document.querySelector('.hold-talk').getAttribute('aria-label')==='Release to stop'",
  );
  await sleep(1200);
  await ui.evaluate(
    "document.querySelector('.hold-talk').dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}))",
  );
  await ui.until("!!document.querySelector('audio')");
  await ui.click("Submit recording");
  await ui.until("!!document.querySelector('#replay')");
  await ui.evaluate("document.querySelector('.feedback-choice.flower').click()");
  await ui.until(
    "document.querySelector('.feedback-choice.flower').getAttribute('aria-pressed')==='true'",
  );
  await ui.until("!!document.querySelector('.reaction[data-impact=flower]')");
  await sleep(180);
  await ui.capture("flower-effect");
  await ui.evaluate("document.querySelectorAll('.node')[1].click()");
  await ui.until(
    "document.querySelector('.rail li[aria-current=step]')===document.querySelectorAll('.rail li')[1] && !document.querySelector('.feedback-choice.egg').disabled",
  );
  await ui.evaluate("document.querySelector('.feedback-choice.egg').click()");
  await ui.until(
    "document.querySelector('.feedback-choice.egg').getAttribute('aria-pressed')==='true'",
  );
  await ui.until("!!document.querySelector('.reaction[data-impact=egg]')");
  await sleep(180);
  await ui.capture("egg-effect");
  await ui.evaluate("document.querySelector('.transcript-switch').click()");
  assert.equal(
    await ui.evaluate("document.querySelector('.transcript-switch').getAttribute('aria-pressed')"),
    "true",
  );
  await ui.until("!document.querySelector('.reaction')");
  await ui.capture("feedback");
  const custom = await ui.evaluate(
    "window.game.list().then(rows=>rows.find(r=>r.title==='明天下午三点在图书馆见。'))",
  );
  assert.equal(custom.flowers, 1);
  assert.equal(custom.eggs, 1);
  await ui.command("Page.reload", {});
  await ui.until("!!document.querySelector('#home')");
  await ui.click("Play");
  await ui.click("History");
  await ui.until("!!document.querySelector('.archive-list button')");
  await ui.evaluate("document.querySelector('.archive-list button').click()");
  await ui.until("!!document.querySelector('#replay')");
  assert.equal(await ui.evaluate("document.querySelectorAll('.feedback-marker').length"), 2);
  assert.equal(
    await ui.evaluate(
      "document.querySelector('.feedback-choice.flower').getAttribute('aria-pressed')",
    ),
    "true",
  );
  await ui.click("Play again");
  await ui.evaluate(
    "(()=>{const s=document.querySelector('[aria-label=\"My turn\"]');s.value='listen';s.dispatchEvent(new Event('change',{bubbles:true}))})()",
  );
  await ui.click("Start");
  await ui.until("!!document.querySelector('[aria-label=Transcript]')");
  assert.ok(
    (await ui.evaluate("document.querySelector('.turn-language').textContent")).includes(
      "Mandarin",
    ),
  );
  console.log(
    "PASS packaged desktop, microphone upload hash, 4/6/8-seat relay, pause, replay, custom first reader, Mandarin-only setup, listening language and persisted step feedback",
  );
} finally {
  await ui.close();
}
