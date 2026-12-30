import { dialectLabel } from "./dialects";
import { summarize } from "./metrics";
import React, { useState, useEffect, useRef } from "react";
import { Player, urlFor } from "./media";
import type { Archive, Feedback } from "./host";
import { api, type Settings, type RecordInfo } from "./bridge";
export function AudioFile({ id, file, volume }: { id: string; file: string; volume: number }) {
  const [samples, setSamples] = useState<Uint8Array>();
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true,
      owned = "";
    setUrl("");
    setError("");
    api
      .audio({ id, file })
      .then((bytes) => {
        if (active) {
          owned = urlFor(bytes);
          setSamples(bytes);
          setUrl(owned);
        }
      })
      .catch(() => {
        if (active) setError("Could not load audio.");
      });
    return () => {
      active = false;
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [id, file]);
  if (url) return <Player src={url} samples={samples} volume={volume} />;
  if (error) return <p role="alert">{error}</p>;
  return (
    <div className="transport audio-placeholder" role="status" aria-label="Loading audio">
      <i />
      <i />
      <span />
    </div>
  );
}
const icons = {
  play: "M7 4L20 12 7 20Z",
  sliders: "M3 6h5m4 0h9M3 18h10m4 0h4M8 3h4v6H8zM13 15h4v6h-4z",
  radio:
    "M3 10q0-2 2-2h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2zM5 8l13-6M15 12h3m-3 4h3M11 14.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  history: "M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2",
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10a7 7 0 0 0 14 0M12 17v5M9 22h6",
  listen: "M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v7H5q-2 0-2-2zM21 14h-4v7h2q2 0 2-2z",
};
export function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      className="glyph"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={name === "play" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
function Timer() {
  const [elapsed, tick] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const id = setInterval(() => tick(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="timer" aria-live="off">
      {elapsed < 12 ? "Sending signal" : "Still working"} · {elapsed}s
    </span>
  );
}
function Tuner() {
  return (
    <svg className="tuner" aria-hidden="true" viewBox="0 0 400 110">
      <path d="M24 75 Q200 -16 376 75" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {Array.from({ length: 61 }, (_, n) => (
        <path
          key={n}
          transform={`rotate(${(n - 30) * 0.91} 200 412)`}
          d={`M200 28v${n % 5 === 0 ? 17 : 7}`}
          stroke={n > 48 ? "#ff754b" : "currentColor"}
          strokeWidth={n % 5 === 0 ? 2 : 1}
        />
      ))}
      <g fill="currentColor" textAnchor="middle" fontFamily="Georgia" fontSize="14">
        {["88", "92", "96", "100", "104", "108"].map((label, i) => (
          <text key={i} x={49 + i * 60} y={15 + Math.pow(i - 2.5, 2) * 5}>
            {label}
          </text>
        ))}
      </g>
      <path className="needle" d="M200 101 L198 13 L202 13Z" fill="#ff7043" />
      <circle cx="200" cy="101" r="6" fill="currentColor" />
    </svg>
  );
}
export function Waiting({ recognizing, step }: { recognizing: boolean; step: number }) {
  return (
    <div className="signal-stage" data-receiving={recognizing} role="status">
      <h2 className="waiting">{recognizing ? "Transcribing" : "Reading aloud"}</h2>
      <Tuner />
      <div className="equalizer" aria-hidden="true">
        {Array.from({ length: 39 }, (_, i) => (
          <i
            key={i}
            style={{
              animationDelay: (i % 7) * -0.17 + "s",
              height: 12 + 36 * Math.abs(Math.sin(i * 0.58)) + "px",
            }}
          />
        ))}
        <span key={step} className="relay-glint" aria-hidden="true" />
        <span aria-hidden="true" className={recognizing ? "scan-carriage" : "transmit-pulse"} />
      </div>
      <Timer key={step} />
    </div>
  );
}
export function Rail({
  count,
  at,
  log,
  select,
}: {
  count: number;
  at: number;
  log?: Archive;
  select?: (i: number) => void;
}) {
  return (
    <div className="topline">
      <div id="rail" style={{ "--seats": count, "--stop": at } as React.CSSProperties}>
        <span className="handoff" aria-hidden="true">
          <i />
        </span>
        <ol className="rail">
          {Array.from({ length: count }, (_, i) => {
            const label = (
              <>
                <b>
                  {i + 1}
                  {i === at && <i className="node-flare" aria-hidden="true" />}
                </b>
                <em>{i % 2 ? "Listen" : "Read"}</em>
                {log && (
                  <>
                    <small>{dialectLabel(log.seats[i].dialect)}</small>
                    {log.moves[i]?.feedback && (
                      <span
                        className={"feedback-marker " + log.moves[i].feedback}
                        aria-label={
                          log.moves[i].feedback === "flower" ? "Flower given" : "Egg thrown"
                        }
                      />
                    )}
                  </>
                )}
              </>
            );
            return (
              <li
                key={i}
                aria-current={i === at ? "step" : undefined}
                className={i === at ? "now" : i < at ? "done" : ""}
              >
                {select ? (
                  <button className="node" onClick={() => select(i)}>
                    {label}
                  </button>
                ) : (
                  label
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <span id="phase">
        {at + 1} / {count}
      </span>
    </div>
  );
}
export function PauseMenu({
  children,
  onResume,
  label = "Game menu",
}: {
  children: React.ReactNode;
  onResume: () => void;
  label?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="panel-menu"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onResume();
      }}
    >
      {children}
    </dialog>
  );
}
export function FeedbackButtons({
  value,
  onChange,
}: {
  value?: Feedback;
  onChange: (v: Feedback | undefined, button: HTMLElement) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  async function choose(next: Feedback, button: HTMLElement) {
    setSaving(true);
    try {
      await onChange(value === next ? undefined : next, button);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="feedback">
      <p>{value ? "Reaction saved. Click again to undo." : "How did this turn go?"}</p>
      <div className="feedback-choices">
        {(["flower", "egg"] as const).map((kind) => (
          <button
            key={kind}
            className={"feedback-choice " + kind}
            aria-pressed={value === kind}
            disabled={saving}
            onClick={(e) => void choose(kind, e.currentTarget)}
          >
            <svg aria-hidden="true" viewBox="0 0 40 48">
              {kind === "flower" ? (
                <>
                  <path d="M20 25v19m0-6c-9 0-12-5-12-8 8 0 12 3 12 8m0-4c8 0 11-5 11-8-7 0-11 3-11 8" />
                  {[0, 72, 144, 216, 288].map((r) => (
                    <ellipse
                      key={r}
                      cx="20"
                      cy="13"
                      rx="5"
                      ry="8"
                      transform={"rotate(" + r + " 20 19)"}
                    />
                  ))}
                  <circle cx="20" cy="19" r="4" />
                </>
              ) : (
                <>
                  <path d="M20 4C12 4 7 21 7 29a13 13 0 0 0 26 0C33 21 28 4 20 4Z" />
                  <path className="egg-mark" d="m13 24 6-3 4 5 5-4" />
                </>
              )}
            </svg>
            <span>
              <strong>{kind === "flower" ? "Give a flower" : "Throw an egg"}</strong>
              <small>{kind === "flower" ? "Nice work" : "Missed it"}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
export function Choice({
  title,
  labels,
  second,
  change,
}: {
  title: string;
  labels: [string, string];
  second: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <div className="field">
      {title}
      <div className="choice" role="group" aria-label={title}>
        {labels.map((name, i) => (
          <button
            key={name}
            aria-pressed={second === Boolean(i)}
            onClick={() => change(Boolean(i))}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
export function LocalModels({ demo }: { demo: boolean }) {
  const [status, setStatus] = useState<string[]>([]),
    [busy, setBusy] = useState(true);
  async function check(start: boolean) {
    setBusy(true);
    try {
      setStatus(await api.localStatus(start));
    } catch {
      setStatus(["Check failed", "Check failed"]);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void check(false);
  }, []);
  return (
    <div className="model-bank">
      <div className="channels">
        {["M5-TTS CustomVoice", "Qwen3-ASR 0.6B"].map((name, i) => (
          <div key={name}>
            <Icon name={i ? "listen" : "mic"} />
            <strong>{i ? "Transcribe" : "Read"}</strong>
            <small data-online={!busy && status[i] === "Connected"}>
              {busy ? "Connecting…" : status[i]}
            </small>
            <div>{name}</div>
          </div>
        ))}
      </div>
      {!demo && (
        <div className="service-row">
          <button type="button" disabled={busy} onClick={() => check(true)}>
            Start services
          </button>
        </div>
      )}
    </div>
  );
}
export function HistoryLine({ records }: { records: RecordInfo[] }) {
  const stats = summarize(records.map((r) => r.metrics));
  return (
    <div className="history-line">
      <span>Turn CER {stats.round}</span>
      <span>Final CER {stats.final}</span>
      <span>Success rate {stats.retained}</span>
    </div>
  );
}

const captions = {
  "Relay setup": "Sound check",
  Settings: "Mixing desk",
  "AI setup": "Voice cast",
  History: "Tape archive",
  Replay: "Playback",
};
export function pageHeading(title: keyof typeof captions) {
  return (
    <div className="page-title">
      <span aria-hidden="true">{captions[title]}</span>
      <h2>{title}</h2>
    </div>
  );
}

export function RelayLength({ length, count }: { length: number; count: (n: number) => void }) {
  return (
    <div className="field">
      Turns
      <div className="row counts" style={{ "--choice": (length - 4) / 2 } as React.CSSProperties}>
        <i className="count-slider" aria-hidden="true" />
        {[4, 6, 8].map((n) => (
          <label key={n}>
            <input
              type="radio"
              name="relay-length"
              checked={n === length}
              onChange={() => count(n)}
            />
            <span>{n}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
