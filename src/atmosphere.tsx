import { useEffect, useRef } from "react";
import type { Feedback } from "./host";
import { levels, reactionSound } from "./sound";

type Pen = CanvasRenderingContext2D;
const tau = 2 * Math.PI;
const motion = matchMedia("(prefers-reduced-motion: reduce)");
function glow(c: Pen, x: number, y: number, r: number, alpha: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(255,205,104,${alpha})`);
  g.addColorStop(1, "rgba(255,137,38,0)");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
function harbor(c: Pen, t: number, home: boolean) {
  c.globalCompositeOperation = "lighter";
  // Reflections follow the painted shoreline, in artwork coordinates.
  const lights = home
    ? [
        [736, 321],
        [560, 345],
        [810, 322],
      ]
    : [
        [216, 364],
        [260, 354],
        [297, 350],
        [358, 339],
        [1190, 341],
        [1264, 342],
        [1335, 348],
        [1381, 351],
      ];
  for (const [x, y] of lights) {
    glow(c, x, y, 26, 0.14 + 0.07 * Math.sin(t * 2 + x));
    for (let i = 0; i < 24; i++) {
      const phase = t * (1.5 + (i % 4) * 0.32) + i * 17 + x;
      const fade = (1 - i / 24) * (0.5 + 0.5 * Math.sin(phase));
      c.fillStyle = `rgba(255,187,83,${0.68 * fade})`;
      c.fillRect(
        x + Math.sin(phase * 0.35) * 16 - i * 0.33,
        y + i * (home ? 1.7 : 4.4) + Math.cos(phase) * 2,
        2 + fade * 21,
        1 + fade,
      );
    }
  }
  if (home) {
    const bins = levels();
    c.save();
    c.strokeStyle = "#ff9e2f";
    c.lineWidth = 4;
    c.lineCap = "round";
    for (let i = -10; i <= 10; i++) {
      const n = Math.abs(i),
        x = 500 + 7 * i;
      const energy = Math.max(bins[2 + n], bins[4 + n * 2]) / 255;
      const h = 1 + Math.exp((-n * n) / 29) * (9 + 7 * Math.sin(t * 4 + i * 0.85) + energy * 26);
      c.beginPath();
      c.moveTo(x, 124 - h);
      c.lineTo(x, 124 + h);
      c.stroke();
    }
    c.restore();
    glow(c, 747, 293, 125, 0.16 + 0.08 * Math.sin(t));
    glow(c, 1232, 548, 68, 0.2 + 0.12 * Math.sin(t * 1.9));
  } else {
    glow(c, 1505, 591, 160, 0.26 + 0.09 * Math.sin(t * 1.35));
    glow(c, 143, 808, 82, 0.23 + 0.13 * Math.sin(5 * t));
    for (let i = 0; i < 35; i++)
      glow(c, 350 + ((i * 187) % 885), 10 + ((i * 41) % 140), 3, 0.5 + 0.5 * Math.sin(t * 1.6 + i));
    const p = (t % 19) / 2.2;
    if (p < 1) {
      const x = 1080 - 345 * p,
        y = 24 + 110 * p,
        g = c.createLinearGradient(x, y, x + 86, y - 28);
      g.addColorStop(0, `rgba(255,240,198,${Math.sin(p * Math.PI)})`);
      g.addColorStop(1, "transparent");
      c.strokeStyle = g;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + 86, y - 28);
      c.stroke();
    }
  }
  for (let i = 0; i < 34; i++) {
    const x = (home ? 490 : 0) + ((i * 223) % (home ? 1090 : 1580)) + Math.sin(t * 0.64 + i) * 25;
    if (!home && x > 380 && x < 1200) continue;
    const y = 984 - ((i * 167 + t * (8 + (i % 10))) % 510);
    const a = 0.5 + 0.5 * Math.sin(i + t * 1.35);
    glow(c, x, y, 8, a * 0.25);
    glow(c, x, y, 2.8, a);
  }
  c.globalCompositeOperation = "source-over";
  for (let i = 0; i < 5; i++) {
    const p = (t * 0.037 + 0.24 - i * 0.032 + 1) % 1;
    const x = (home ? 590 : 380) + p * (home ? 610 : 800),
      y = (home ? 150 : 162) + (i % 3) * 13 + 26 * Math.sin(p * 5 + i * 0.2);
    c.save();
    c.translate(x, y);
    c.scale(0.6 + i * 0.1, 0.6 + i * 0.1);
    c.globalAlpha = Math.min(1, p * 8, (1 - p) * 8) * 0.84;
    c.strokeStyle = home ? "#452f2b" : "#fbe8bc";
    c.lineWidth = 2;
    const h = -3 + 6 * Math.sin(t * 3.5 + i * 2);
    c.beginPath();
    c.moveTo(-12, h);
    c.quadraticCurveTo(-5, h - 3, 0, 2);
    c.quadraticCurveTo(5, h - 3, 12, h);
    c.stroke();
    c.restore();
  }
}
export function Studio({ home, paused }: { home: boolean; paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!,
      c = el.getContext("2d")!;
    let frame = 0,
      last = 0,
      elapsed = 0;
    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (now - last < 33) return;
      elapsed += Math.min(80, now - last) / 1000;
      last = now;
      c.clearRect(0, 0, 1586, 992);
      harbor(c, elapsed, home);
    }
    function sync() {
      cancelAnimationFrame(frame);
      if (motion.matches) c.clearRect(0, 0, 1586, 992);
      else if (!document.hidden && !paused) frame = requestAnimationFrame(draw);
    }
    sync();
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [home, paused]);
  return (
    <div className="studio" aria-hidden="true">
      <canvas ref={ref} width="1586" height="992" />
    </div>
  );
}

function oval(c: Pen, x: number, y: number, w: number, h: number, fill: string, angle = 0) {
  c.fillStyle = fill;
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, tau);
  c.fill();
}
function blossom(c: Pen, x: number, y: number, r: number, color: string) {
  c.save();
  c.translate(x, y);
  for (let i = 0; i < 9; i++) {
    c.rotate(tau / 9);
    oval(c, 0, -r * 0.62, r * 0.32, r * 0.54, color);
    oval(c, 0, -r * 0.56, r * 0.12, r * 0.32, "#ffebcd70");
  }
  oval(c, 0, 0, r * 0.38, r * 0.38, "#f4a32e");
  oval(c, -2, -2, r * 0.21, r * 0.19, "#ffe98b");
  c.restore();
}
function bouquet(c: Pen) {
  for (let i = -2; i <= 2; i++) {
    c.save();
    c.rotate(i * 0.37);
    c.fillStyle = "#45875d";
    c.fillRect(-2, -53, 4, 91);
    oval(c, 8, -22, 8, 19, "#7fa453", 0.64);
    blossom(
      c,
      0,
      -54 + Math.abs(i) * 7,
      19,
      ["#ffdd91", "#ff8989", "#fff7da", "#ee576b", "#ffd77e"][i + 2],
    );
    c.restore();
  }
  c.fillStyle = "#eac18a";
  c.beginPath();
  c.moveTo(-39, -12);
  c.lineTo(33, -1);
  c.lineTo(6, 50);
  c.lineTo(-10, 46);
  c.fill();
  oval(c, -11, 15, 14, 7, "#b93836", 0.35);
  oval(c, 11, 15, 14, 7, "#d54035", -0.35);
  oval(c, 0, 17, 6, 6, "#fb7650");
}
function splat(c: Pen) {
  c.fillStyle = "#fff6ddeb";
  c.beginPath();
  for (let i = 0; i < 120; i++) {
    const a = (tau * i) / 120,
      r = 42 + 8 * Math.sin(a * 5) + 5 * Math.sin(a * 9);
    c.lineTo(Math.cos(a) * r * 1.25, Math.sin(a) * r * 0.85);
  }
  c.fill();
  oval(c, 0, 4, 25, 22, "#f08b18");
  oval(c, 0, 0, 24, 21, "#ffbd18");
  oval(c, -8, -8, 8, 4, "#fff4ab", -0.5);
}
export function reactToTrack(kind: Feedback, button: HTMLElement, volume: number) {
  const target = document.querySelector(".replay-track");
  if (!target || !button.isConnected || motion.matches) return;
  const a = button.getBoundingClientRect(),
    b = target.getBoundingClientRect();
  const canvas = document.createElement("canvas");
  canvas.className = "reaction";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const c = canvas.getContext("2d")!;
  document.body.append(canvas);
  // A minimized window can stop receiving animation frames altogether.
  // Expire the overlay independently so stale reactions never survive a replay.
  const started = performance.now();
  const cleanup = window.setTimeout(() => canvas.remove(), 2300);
  const flower = kind === "flower";
  const destX = b.left + b.width * 0.5,
    destY = b.top + b.height * 0.43;
  let sounded = false;
  function draw(now: number) {
    const t = Math.max(0, now - started) / 1000;
    const impact = t - 0.43;
    if (!canvas.isConnected || t > 1.85 || !target?.isConnected || document.hidden) {
      clearTimeout(cleanup);
      canvas.remove();
      return;
    }
    c.clearRect(0, 0, canvas.width, canvas.height);
    const p = Math.min(1, t / 0.43);
    const x = (a.left + a.width / 2) * (1 - p) + destX * p,
      y = (a.top + a.height / 2) * (1 - p) + destY * p - 4 * p * (1 - p) * (flower ? 52 : 118);
    if (!sounded && impact >= 0) {
      sounded = true;
      canvas.dataset.impact = kind;
      reactionSound(kind, volume);
    }
    c.save();
    c.translate(x, y);
    c.globalAlpha = Math.min(1, (1.85 - t) * 2.6);
    const z =
      0.36 + p * 0.64 + 0.16 * Math.sin(impact * 17) * Math.exp(-Math.max(0, impact) * 5) * p;
    c.scale(z, z);
    c.shadowColor = "#27140c50";
    c.shadowBlur = 6;
    if (flower) {
      c.rotate((p - 1) * 0.8);
      bouquet(c);
    } else if (impact < 0) {
      c.rotate(p * 7);
      oval(c, 0, 0, 19, 26, "#ffe4b8");
      oval(c, -7, -9, 5, 9, "#fff7e1", 0.3);
    } else splat(c);
    c.restore();
    if (impact > 0 && !motion.matches) {
      for (let i = 0; i < 34; i++) {
        const angle = i * 2.4,
          speed = (flower ? 140 : 85) + ((i * 37) % 175);
        const dx = Math.cos(angle) * speed * impact,
          dy = (Math.sin(angle) * speed * 0.78 - 120) * impact + 260 * impact * impact;
        c.save();
        c.translate(x + dx, y + dy);
        c.rotate(i + impact * 6);
        c.globalAlpha = Math.max(0, 1 - impact * 0.81);
        if (flower && i % 5 === 0) blossom(c, 0, 0, 10, "#ff9c92");
        else
          oval(
            c,
            0,
            0,
            3 + (i % 3),
            6 + (i % 4),
            flower ? ["#ffad99", "#fff2ba", "#fa6473"][i % 3] : i % 3 ? "#fff4d8" : "#ffc32c",
          );
        c.restore();
      }
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
