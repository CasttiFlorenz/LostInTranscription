import { useEffect, useRef, useState } from "react";
export function Player({
  src,
  volume = 80,
  samples,
}: {
  src: string;
  volume?: number;
  samples?: Uint8Array;
}) {
  const ref = useRef<HTMLAudioElement>(null),
    [time, setTime] = useState(0),
    [duration, setDuration] = useState(0),
    [playing, setPlaying] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setError("");
  }, [src]);
  useEffect(() => {
    if (ref.current) ref.current.volume = volume / 100;
  }, [volume, src]);
  const [peaks, setPeaks] = useState<number[]>([]);
  useEffect(() => {
    if (!samples) return;
    let active = true;
    const decoder = new OfflineAudioContext(1, 1, 16000);
    decoder
      .decodeAudioData(new Uint8Array(samples).buffer)
      .then((buffer) => {
        if (!active) return;
        const data = buffer.getChannelData(0),
          bars = Array<number>(88).fill(0);
        for (let i = 0; i < data.length; i++) {
          const bin = Math.floor((i * bars.length) / data.length);
          bars[bin] = Math.max(bars[bin], Math.abs(data[i]));
        }
        const max = Math.max(0.001, ...bars);
        setPeaks(bars.map((v) => Math.max(6, Math.sqrt(v / max) * 100)));
      })
      .catch(() => {
        if (active) setPeaks([]);
      });
    return () => {
      active = false;
    };
  }, [samples]);
  const seekBar = useRef<HTMLInputElement>(null);
  function syncPosition() {
    const a = ref.current,
      bar = seekBar.current;
    if (!a || !bar) return;
    const position = Number.isFinite(a.currentTime) ? a.currentTime : 0;
    bar.value = String(position);
    bar.parentElement!.style.setProperty(
      "--played",
      (a.duration > 0 ? position / a.duration : 0) * 100 + "%",
    );
  }
  useEffect(() => {
    syncPosition();
    if (!playing) return;
    let frame = 0;
    const draw = () => {
      syncPosition();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [playing, src, duration]);
  const clock = (n: number) =>
    Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
  return (
    <div className="transport" data-playing={playing}>
      <div className="play-lights" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <i key={i} style={{ animationDelay: -(i % 4) * 0.16 + "s" }} />
        ))}
      </div>
      <audio
        key={src}
        ref={ref}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(Math.floor(e.currentTarget.currentTime))}
        onSeeked={syncPosition}
        onEnded={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setError("Could not load audio.")}
      />
      <button
        className="toggle"
        aria-label={playing ? "Pause" : "Play"}
        onClick={() => {
          const a = ref.current!;
          if (playing) a.pause();
          else a.play().catch(() => setError("Playback failed."));
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d={playing ? "M5 4h5v16H5zM14 4h5v16h-5z" : "M6 3L21 12 6 21Z"}
          />
        </svg>
      </button>
      <button
        className="rewind"
        aria-label="Rewind"
        onClick={() => {
          const a = ref.current!;
          a.pause();
          a.currentTime = 0;
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path fill="currentColor" d="M4 4h3v16H4zM20 4 8 12l12 8Z" />
        </svg>
      </button>
      <div className="scrub">
        {peaks.length > 0 &&
          ["wave", "wave played"].map((name) => (
            <div key={name} aria-hidden="true" className={name}>
              {peaks.map((height, i) => (
                <i key={i} style={{ height: height + "%" }} />
              ))}
            </div>
          ))}
        <input
          ref={seekBar}
          aria-label="Playback position"
          type="range"
          min="0"
          max={duration || 1}
          step="0.01"
          defaultValue="0"
          onChange={(e) => {
            ref.current!.currentTime = Number(e.target.value);
            syncPosition();
          }}
        />
      </div>
      <output>{error || clock(time) + " / " + clock(duration)}</output>
    </div>
  );
}

function pcmWav(samples: Float32Array, rate: number) {
  const bytes = new Uint8Array(44 + samples.length * 2),
    v = new DataView(bytes.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, bytes.length - 8, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((n, i) =>
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, n)) * (n < 0 ? 32768 : 32767), true),
  );
  return bytes;
}
export function urlFor(bytes: Uint8Array) {
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "audio/wav" }));
}
export function Recorder({
  submit,
  volume,
  disabled,
}: {
  submit: (b: Uint8Array) => void;
  volume: number;
  disabled: boolean;
}) {
  const [phase, setPhase] = useState("idle"),
    [error, setError] = useState(""),
    [result, setResult] = useState<Uint8Array | null>(null);
  const [src, setSrc] = useState(""),
    rec = useRef<MediaRecorder | null>(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const r = rec.current;
      if (r?.state === "recording") r.stop();
      r?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (!result) {
      setSrc("");
      return;
    }
    const u = urlFor(result);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [result]);
  const held = useRef(false),
    [seconds, setSeconds] = useState(0),
    meter = useRef<HTMLDivElement>(null);
  function release() {
    held.current = false;
    if (rec.current?.state === "recording") rec.current.stop();
  }
  useEffect(() => {
    if (disabled) release();
  }, [disabled]);
  useEffect(() => {
    window.addEventListener("blur", release);
    return () => window.removeEventListener("blur", release);
  }, []);
  useEffect(() => {
    if (phase !== "recording" || !rec.current) return;
    const ctx = new AudioContext(),
      analyser = ctx.createAnalyser(),
      source = ctx.createMediaStreamSource(rec.current.stream);
    analyser.fftSize = 256;
    source.connect(analyser);
    const bins = new Uint8Array(analyser.frequencyBinCount),
      start = performance.now();
    const timer = setInterval(() => {
      analyser.getByteFrequencyData(bins);
      setSeconds(Math.floor((performance.now() - start) / 1000));
      Array.from(meter.current?.children ?? []).forEach((bar, i) => {
        (bar as HTMLElement).style.transform =
          "scaleY(" + (0.1 + (bins[1 + i * 2] / 255) * 0.9) + ")";
      });
    }, 60);
    return () => {
      clearInterval(timer);
      source.disconnect();
      void ctx.close();
    };
  }, [phase]);
  async function record() {
    if (disabled || phase !== "idle" || held.current) return;
    held.current = true;
    setSeconds(0);
    document.querySelectorAll("audio").forEach((a) => a.pause());
    setError("");
    setPhase("asking");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || !held.current) {
        stream.getTracks().forEach((t) => t.stop());
        if (alive.current) setPhase("idle");
        return;
      }
      const r = new MediaRecorder(stream),
        parts: BlobPart[] = [];
      rec.current = r;
      r.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      r.onstop = async () => {
        r.stream.getTracks().forEach((t) => t.stop());
        if (!alive.current) return;
        setPhase("encoding");
        const ctx = new AudioContext();
        try {
          const raw = await ctx.decodeAudioData(await new Blob(parts).arrayBuffer());
          const offline = new OfflineAudioContext(1, Math.ceil(raw.duration * 16000), 16000);
          const source = offline.createBufferSource();
          source.buffer = raw;
          source.connect(offline.destination);
          source.start();
          const output = await offline.startRendering();
          if (alive.current) setResult(pcmWav(output.getChannelData(0), 16000));
        } catch {
          if (alive.current) setError("Could not process the recording. Please record again.");
        } finally {
          await ctx.close();
          if (alive.current) setPhase("idle");
        }
      };
      r.start();
      setPhase("recording");
    } catch {
      held.current = false;
      stream?.getTracks().forEach((t) => t.stop());
      setError("Microphone unavailable. Check your device and microphone permissions.");
      setPhase("idle");
    }
  }
  const micLabel =
    phase === "recording"
      ? "Release to stop"
      : phase === "asking"
        ? "Opening mic"
        : phase === "encoding"
          ? "Processing"
          : result
            ? "Hold to retry"
            : "Hold to talk";
  return (
    <>
      <div className="row record-control" data-recording={phase === "recording"}>
        {phase === "recording" && (
          <div className="voice-bubble">
            <div ref={meter} className="voice-meter" aria-hidden="true">
              {Array.from({ length: 17 }, (_, i) => (
                <i key={i} />
              ))}
            </div>
            <time>
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
            </time>
          </div>
        )}
        <button
          className="hold-talk"
          aria-label={micLabel}
          title={micLabel}
          disabled={disabled || phase === "encoding"}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            void record();
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onKeyDown={(e) => {
            if ([" ", "Enter"].includes(e.key)) {
              e.preventDefault();
              if (!e.repeat) void record();
            }
          }}
          onKeyUp={(e) => {
            if ([" ", "Enter"].includes(e.key)) {
              e.preventDefault();
              release();
            }
          }}
          onBlur={release}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          >
            <rect x="11" y="3" width="10" height="16" rx="5" />
            <path d="M7 14a9 9 0 0 0 18 0M16 23v5m-5 0h10" />
          </svg>
        </button>
      </div>
      <span className="mic-tip">{micLabel}</span>
      {src && <Player src={src} volume={volume} />}
      {result && src && phase === "idle" && (
        <button className="primary" disabled={disabled} onClick={() => submit(result)}>
          Submit recording
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
