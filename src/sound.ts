import { useEffect, useRef } from "react";
let audio: AudioContext | undefined;
function context() {
  return (audio ??= new AudioContext());
}
let meter: AnalyserNode | undefined;
const spectrum = new Uint8Array(256);
export function levels() {
  spectrum.fill(0);
  meter?.getByteFrequencyData(spectrum);
  return spectrum;
}
function note(
  ctx: AudioContext,
  hz: number,
  time: number,
  length: number,
  gain: number,
  type: OscillatorType = "sine",
  endHz = hz,
) {
  const o = ctx.createOscillator(),
    g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(hz, time);
  o.frequency.exponentialRampToValueAtTime(endHz, time + length);
  g.gain.setValueAtTime(0.00001, time);
  g.gain.exponentialRampToValueAtTime(Math.max(0.00002, gain), time + 0.009);
  g.gain.exponentialRampToValueAtTime(0.00001, time + length);
  o.connect(g);
  if (!meter) {
    meter = ctx.createAnalyser();
    meter.fftSize = 512;
    meter.smoothingTimeConstant = 0.76;
    meter.connect(ctx.destination);
  }
  g.connect(meter);
  o.start(time);
  o.stop(time + length);
  o.onended = () => {
    o.disconnect();
    g.disconnect();
  };
}
export function buttonSound(volume: number, kind: "tap" | "confirm" | "back") {
  if (!volume) return;
  const c = context(),
    t = c.currentTime;
  void c.resume();
  const pitch = kind === "back" ? 392 : kind === "confirm" ? 587 : 494;
  note(c, pitch, t, 0.16, volume / 3400, "sine", pitch * 0.997);
  note(c, pitch * 2.01, t, 0.07, volume / 9500);
  if (kind !== "tap")
    note(c, pitch * (kind === "back" ? 0.75 : 1.5), t + 0.085, 0.28, volume / 4500);
}

type Scene = "menu" | "relay" | "review";
// Original 6/8 score. Bass, fifth, third, seventh, colour tone.
const harmony = [
  [38, 45, 54, 61, 64],
  [35, 42, 50, 57, 61],
  [31, 38, 47, 54, 57],
  [33, 40, 49, 55, 59],
  [38, 45, 54, 61, 64],
  [30, 37, 45, 52, 57],
  [31, 38, 47, 54, 57],
  [33, 40, 50, 55, 59],
  [35, 42, 50, 57, 61],
  [30, 37, 45, 52, 57],
  [31, 38, 47, 54, 57],
  [38, 45, 54, 61, 64],
  [28, 35, 43, 50, 54],
  [33, 40, 49, 55, 59],
  [38, 45, 54, 57, 64],
  [33, 40, 50, 55, 59],
];
const phrases: Record<Scene, number[][]> = {
  menu: [
    [69, 0, 73, 76, 0, 74],
    [73, 0, 0, 69, 0, 66],
    [67, 0, 69, 71, 0, 74],
    [73, 0, 0, 0, 64, 66],
    [69, 0, 0, 76, 78, 0],
    [76, 0, 73, 69, 0, 0],
    [71, 0, 74, 78, 0, 76],
    [74, 0, 0, 73, 0, 0],
    [78, 0, 81, 83, 0, 81],
    [76, 0, 0, 73, 0, 69],
    [71, 0, 74, 76, 0, 78],
    [76, 0, 0, 69, 0, 0],
    [67, 0, 71, 74, 0, 76],
    [73, 0, 69, 67, 0, 64],
    [66, 0, 0, 62, 0, 0],
    [0, 0, 0, 64, 0, 66],
  ],
  relay: [
    [66, 0, 0, 69],
    [0, 0, 0, 66],
    [67, 0, 0, 71],
    [69],
    [64, 0, 0, 66],
    [0, 0, 0, 64],
    [62, 0, 0, 67],
    [0],
  ],
  review: [[74, 0, 0, 73], [69], [71, 0, 0, 67], [64], [66, 0, 0, 69], [73], [71, 0, 0, 69], [0]],
};
function piano(
  c: AudioContext,
  bus: GainNode,
  midi: number,
  t: number,
  level: number,
  hold: number,
) {
  const freq = 440 * 2 ** ((midi - 69) / 12);
  for (const [ratio, weight] of [
    [1, 1],
    [2.001, 0.29],
    [3.006, 0.09],
    [4.018, 0.03],
  ]) {
    const osc = c.createOscillator(),
      g = c.createGain();
    osc.frequency.value = freq * ratio;
    const peak = level * weight,
      end = t + hold / Math.sqrt(ratio);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.014);
    g.gain.exponentialRampToValueAtTime(peak * 0.31, t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.00001, end);
    osc.connect(g).connect(bus);
    osc.start(t);
    osc.stop(end + 0.02);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
  }
}
export function useMusic(volume: number, scene: Scene, quiet: boolean) {
  const bus = useRef<GainNode | null>(null);
  const enabled = volume > 0;
  useEffect(() => {
    if (!enabled) return;
    const c = context(),
      mix = c.createGain(),
      out = c.createGain(),
      delay = c.createDelay(),
      echo = c.createGain();
    if (!meter) {
      meter = c.createAnalyser();
      meter.fftSize = 512;
      meter.smoothingTimeConstant = 0.76;
      meter.connect(c.destination);
    }
    bus.current = out;
    out.gain.value = 0;
    mix.connect(out).connect(meter);
    delay.delayTime.value = 0.32;
    echo.gain.value = 0.14;
    mix.connect(delay).connect(echo).connect(out);
    const unlock = () => {
      void c.resume();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    let step = 0,
      next = c.currentTime + 0.05;
    const interval = 60 / (scene === "relay" ? 72 : 64) / 2;
    const tick = () => {
      if (document.hidden || c.state !== "running") return;
      if (next < c.currentTime) next = c.currentTime + 0.03;
      while (next < c.currentTime + 0.18) {
        const bar = Math.floor(step / 6),
          beat = step % 6,
          chord = harmony[bar % harmony.length];
        const melody = phrases[scene][bar % phrases[scene].length][beat];
        const tone = chord[[0, 1, 2, 3, 4, 2][beat]];
        if (beat !== 5 && (scene === "menu" || beat % 2 === 0))
          piano(c, mix, tone, next, beat === 0 ? 0.105 : 0.055, beat === 0 ? 4.6 : 2.9);
        if (melody) piano(c, mix, melody, next + 0.023, beat === 0 ? 0.118 : 0.09, 3.3);
        next += interval;
        step++;
      }
    };
    const timer = setInterval(tick, 75);
    tick();
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      out.gain.setTargetAtTime(0, c.currentTime, 0.09);
      bus.current = null;
      setTimeout(() => {
        out.disconnect();
        mix.disconnect();
        delay.disconnect();
        echo.disconnect();
      }, 650);
    };
  }, [enabled, scene]);
  useEffect(() => {
    const out = bus.current;
    if (!out) return;
    const refresh = () => {
      const muted =
        quiet || document.hidden || !!document.querySelector('.transport[data-playing="true"]');
      out.gain.setTargetAtTime(
        muted ? 0 : (volume / 100) * (scene === "menu" ? 1 : 0.65),
        out.context.currentTime,
        muted ? 0.025 : 0.22,
      );
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    const observer = new MutationObserver(refresh);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["data-playing"],
      childList: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [volume, scene, quiet]);
}

export function reactionSound(kind: "flower" | "egg", volume: number) {
  if (!volume) return;
  const ctx = context(),
    t = ctx.currentTime;
  if (kind === "flower") {
    [523, 659, 784, 1047].forEach((hz, i) => note(ctx, hz, t + i * 0.06, 0.36, volume / 3400));
  } else {
    note(ctx, 245, t, 0.16, volume / 1700, "triangle", 43);
    note(ctx, 980, t + 0.025, 0.09, volume / 5900, "triangle", 92);
    note(ctx, 470, t + 0.115, 0.105, volume / 4500, "sine", 95);
  }
}
