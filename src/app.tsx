import { dialectLabel } from "./dialects";
import { Studio, reactToTrack } from "./atmosphere";
import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Recorder } from "./media";
import { transcriptDisplay } from "./transcript";
import { dialects } from "./lineup";
import { localDialects } from "./provider";
import type { HumanPosition } from "./lineup";
import type { Archive, Submission } from "./host";
import { backendFields } from "./options";
import type { BackendOptions } from "./options";
import { useMusic, buttonSound } from "./sound";
import { api, type View, type Settings, type RecordInfo } from "./bridge";
import {
  AudioFile,
  Icon,
  Waiting,
  Rail,
  PauseMenu,
  FeedbackButtons,
  Choice,
  LocalModels,
  HistoryLine,
  pageHeading,
  RelayLength,
} from "./controls";
function App() {
  const [starting, setStarting] = useState(false);
  const historyFrom = useRef("lobby");
  const [screen, page] = useState("home"),
    [prefs, configure] = useState<Settings | null>(null),
    [demo, setDemo] = useState(false),
    [configured, setConfigured] = useState(false);
  const [error, report] = useState(""),
    [length, count] = useState(6),
    [mixed, mode] = useState(true),
    [menu, overlay] = useState(false),
    [sub, subpage] = useState(false);
  const [view, update] = useState<View | null>(null),
    [archive, replay] = useState<Archive | null>(null),
    [at, select] = useState(0),
    [records, listing] = useState<RecordInfo[]>([]),
    [draft, write] = useState("");
  const [replaceKey, setReplaceKey] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const [shuffled, setShuffled] = useState(false);
  const [humanPosition, setHumanPosition] = useState<HumanPosition>("random"),
    [topicMode, setTopicMode] = useState("system"),
    [topic, setTopic] = useState("");
  const [originalText, setOriginalText] = useState(false);
  const [deleting, setDeleting] = useState("");
  useMusic(
    prefs?.music ?? 0,
    screen === "turn" ? "relay" : screen === "replay" ? "review" : "menu",
    !!(screen === "turn" && view?.human),
  );
  // Ignore in-flight results after the player leaves the current relay.
  const token = useRef(0),
    lock = useRef(false),
    [busy, working] = useState(false);
  useEffect(() => {
    const syncVisibility = () =>
      document.documentElement.toggleAttribute("data-window-hidden", document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      document.documentElement.removeAttribute("data-window-hidden");
    };
  }, []);
  function fail(e: unknown) {
    report(
      String(e instanceof Error ? e.message : e).replace(
        /^Error invoking remote method.*?Error: /,
        "",
      ),
    );
  }
  useEffect(() => {
    api
      .settings()
      .then((v) => {
        configure(v.settings);
        setDemo(v.demo);
        setConfigured(v.configured);
      })
      .catch(fail);
  }, []);
  function invalidate() {
    token.current++;
    lock.current = false;
    working(false);
  }
  async function next(submission: Submission = {}) {
    if (!view || lock.current) return;
    const version = token.current;
    lock.current = true;
    working(true);
    try {
      const v = await api.advance({ address: view.address, submission });
      if (version !== token.current) return;
      update(v);
      if (v.address.step !== view.address.step) write("");
      if (v.archive) {
        replay(v.archive);
        select(0);
        page("replay");
      }
    } catch (e) {
      if (version === token.current) fail(e);
    } finally {
      if (version === token.current) {
        lock.current = false;
        working(false);
      }
    }
  }
  useEffect(() => {
    if (screen === "turn" && !menu && view?.status === "ready" && !view.human) {
      const t = setTimeout(() => void next(), 550);
      return () => clearTimeout(t);
    }
  }, [screen, menu, view]);
  function go(s: string) {
    setDeleting("");
    setReplaceKey(false);
    report("");
    page(s);
  }
  async function start() {
    if (starting) return;
    setStarting(true);
    report("");
    try {
      const v = await api.start({
        length,
        mixed,
        shuffled,
        humanPosition: mixed ? (topicMode === "custom" ? "first" : humanPosition) : undefined,
        promptText: mixed && topicMode === "custom" ? topic : undefined,
      });
      invalidate();
      write("");
      update(v);
      setOriginalText(false);
      go("turn");
    } catch (e) {
      fail(e);
    } finally {
      setStarting(false);
    }
  }
  async function toggleMenu() {
    invalidate();
    document.querySelectorAll("audio").forEach((a) => a.pause());
    overlay(true);
    if (screen === "turn") update(await api.pause());
  }
  async function resume() {
    if (screen === "turn") update(await api.resume());
    overlay(false);
    subpage(false);
  }
  async function home(s: string) {
    invalidate();
    await api.cancel();
    update(null);
    replay(null);
    overlay(false);
    subpage(false);
    go(s);
  }
  async function save() {
    if (!prefs) return;
    try {
      const key = prefs.backend === "cloud" ? keyInput.current?.value.trim() : undefined;
      if (!prefs.pool.some((d) => availableDialects.includes(d)))
        throw Error("Choose at least one dialect.");
      configure(
        await api.saveSettings({
          ...prefs,
          pool: prefs.pool.filter((d) => availableDialects.includes(d)),
          key,
        }),
      );
      if (key) {
        setConfigured(true);
        if (keyInput.current) keyInput.current.value = "";
      }
      if (sub) {
        subpage(false);
        report("");
      } else go("home");
    } catch (e) {
      fail(e);
    }
  }
  async function library() {
    try {
      listing(await api.list());
      historyFrom.current = screen;
      go("library");
    } catch (e) {
      fail(e);
    }
  }
  if (!prefs) return <main>{error || "Loading…"}</main>;
  const availableDialects =
    prefs.backend === "local"
      ? localDialects
      : prefs.cloud.BAILIAN_TTS_MODEL === "qwen-audio-3.1-tts-flash"
        ? dialects
        : dialects.slice(0, 3);
  const change = (p: Partial<Settings>) => configure({ ...prefs, ...p });
  function switchBackend(backend: string) {
    if (!prefs) return;
    const pools = { ...prefs.pools, [prefs.backend]: prefs.pool };
    change({
      backend,
      pools,
      pool: pools[backend] ?? [...(backend === "local" ? localDialects : dialects)],
    });
  }

  async function discard() {
    try {
      configure((await api.settings()).settings);
      if (sub) {
        subpage(false);
        report("");
      } else go("home");
    } catch (e) {
      fail(e);
    }
  }
  const actions = (label: string) => (
    <div className="actions">
      <button onClick={discard}>Back</button>
      <button className="primary" onClick={save}>
        {label}
      </button>
    </div>
  );
  const settings = (
    <>
      {(["volume", "effects", "music"] as const).map((k, i) => (
        <label key={k} className="field">
          {["Voice volume", "Sound effects", "Music volume"][i]}{" "}
          <input
            type="range"
            min="0"
            max="100"
            value={prefs[k]}
            onChange={(e) => change({ [k]: +e.target.value })}
          />
          {prefs[k]}
        </label>
      ))}
      <label className="field">
        Show transcripts in replays
        <input
          type="checkbox"
          checked={prefs.subtitles}
          onChange={(e) => change({ subtitles: e.target.checked })}
        />
      </label>
      {actions("Save settings")}
    </>
  );
  const settingsPage = (
    <div className="grid">
      <div className="side">{pageHeading("Settings")}</div>
      <div className="paper">{settings}</div>
    </div>
  );
  const move = archive?.moves[at];
  return (
    <main
      onClick={(e) => {
        const b = (e.target as Element).closest(
          "button,summary,input[type=checkbox],input[type=radio]",
        );
        if (b && !b.closest(".transport,.record-control,.feedback"))
          buttonSound(
            prefs.effects,
            b.classList.contains("primary") ? "confirm" : b.textContent === "Back" ? "back" : "tap",
          );
      }}
    >
      {!sub && (screen === "turn" || screen === "replay") && (
        <button className="gear" aria-label="Game menu" onClick={toggleMenu}>
          <span aria-hidden="true">Ⅱ</span>
        </button>
      )}
      <Studio home={screen === "home"} paused={menu} />
      <section
        hidden={sub}
        key={screen}
        id={screen}
        className={"active " + (["home", "settings", "config"].includes(screen) ? "" : "stage")}
      >
        {screen === "home" && (
          <div className="title-menu">
            <h1>Lost in Transcription</h1>
            <nav aria-label="Main menu">
              <button className="primary" onClick={() => go("lobby")}>
                <Icon name="play" />
                Play
              </button>
              <button onClick={() => go("config")}>
                <Icon name="radio" />
                AI setup
              </button>
              <button onClick={() => go("settings")}>
                <Icon name="sliders" />
                Settings
              </button>
              <button onClick={() => api.exit()}>Quit</button>
            </nav>
            <div className="station">
              <i />
              {demo ? "Offline demo" : prefs.backend === "local" ? "Local models" : "Bailian API"}
            </div>
          </div>
        )}
        {screen === "settings" && settingsPage}
        {screen === "config" && (
          <div className="grid">
            <div className="side">{pageHeading("AI setup")}</div>
            <div className="paper console">
              <label>
                Backend{" "}
                <select value={prefs.backend} onChange={(e) => switchBackend(e.target.value)}>
                  <option value="cloud">Bailian API</option>
                  <option value="local">Local models</option>
                </select>
              </label>
              {prefs.backend === "local" && (
                <>
                  <LocalModels demo={demo} />
                  <label>
                    Recognition
                    <select
                      value={prefs.localLanguageMode ?? "auto"}
                      onChange={(e) =>
                        change({ localLanguageMode: e.target.value as "auto" | "known" })
                      }
                    >
                      <option value="auto">Auto-detect</option>
                      <option value="known">Match speaker</option>
                    </select>
                  </label>
                  <p>
                    Matching uses the previous speaker’s dialect. Sichuanese is recognized as
                    Chinese.
                  </p>
                </>
              )}
              <label hidden={prefs.backend !== "cloud"}>
                Bailian API Key
                {configured && !replaceKey && !demo ? (
                  <span className="saved-key">
                    <span aria-label="Saved key">••••••••</span>
                    <button type="button" onClick={() => setReplaceKey(true)}>
                      Replace
                    </button>
                  </span>
                ) : (
                  <input
                    ref={keyInput}
                    type="password"
                    disabled={demo}
                    autoComplete="off"
                    placeholder={
                      demo
                        ? "Offline demo"
                        : configured
                          ? "Leave blank to keep the current key"
                          : "Enter your API key"
                    }
                  />
                )}
              </label>
              {prefs.backend === "cloud" && (
                <details className="routing">
                  <summary>
                    <Icon name="sliders" />
                    Models, voices and endpoints
                  </summary>
                  <button
                    type="button"
                    onClick={() =>
                      change({
                        cloud: {
                          ...prefs.cloud,
                          BAILIAN_TTS_MODEL: "qwen-audio-3.1-tts-flash",
                          BAILIAN_VOICE_ZH: "longanhuan_v3.1",
                          BAILIAN_VOICE_YUE: "longanhuan_v3.1",
                          BAILIAN_VOICE_CHUAN: "longanhuan_v3.1",
                        },
                      })
                    }
                  >
                    Use 3.1 Flash dialect preset
                  </button>
                  <div className="routing-grid">
                    {(Object.keys(backendFields) as (keyof BackendOptions)[]).map((k) => (
                      <label key={k}>
                        {backendFields[k]}
                        <input
                          value={prefs.cloud[k]}
                          placeholder={k.includes("VOICE") ? "Compatible voice ID" : ""}
                          onChange={(e) =>
                            change({ cloud: { ...prefs.cloud, [k]: e.target.value.trim() } })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </details>
              )}
              <h3>Dialects</h3>
              <div className="row">
                {availableDialects.map((d) => (
                  <label key={d}>
                    <input
                      type="checkbox"
                      checked={prefs.pool.includes(d)}
                      onChange={(e) =>
                        change({
                          pool: e.target.checked
                            ? [...prefs.pool, d]
                            : prefs.pool.filter((x) => x !== d),
                        })
                      }
                    />
                    {dialectLabel(d)}
                  </label>
                ))}
              </div>
              {actions("Save configuration")}
            </div>
          </div>
        )}
        {screen === "lobby" && (
          <>
            {pageHeading("Relay setup")}
            <Choice
              title="Mode"
              labels={["You + AI", "AI only"]}
              second={!mixed}
              change={(v) => mode(!v)}
            />
            <Choice
              title="Listener dialect"
              labels={["Match", "Shuffle"]}
              second={shuffled}
              change={setShuffled}
            />
            {mixed && (
              <>
                <label className="field">
                  Prompt
                  <select
                    aria-label="Prompt"
                    value={topicMode}
                    onChange={(e) => setTopicMode(e.target.value)}
                  >
                    <option value="system">Random prompt</option>
                    <option value="custom">Write and read my own</option>
                  </select>
                </label>
                {topicMode === "custom" ? (
                  <div className="topic-entry">
                    <label>
                      My prompt
                      <textarea
                        aria-label="My prompt"
                        value={topic}
                        onChange={(e) => setTopic(e.target.value)}
                        placeholder="Write a sentence for the relay"
                      />
                    </label>
                    <p className="hint">{[...topic].length} / 120 characters · You read first</p>
                  </div>
                ) : (
                  <label className="field">
                    My turn
                    <select
                      aria-label="My turn"
                      value={humanPosition}
                      onChange={(e) => setHumanPosition(e.target.value as HumanPosition)}
                    >
                      <option value="random">Random turn</option>
                      <option value="first">First · Read</option>
                      <option value="listen">Second · Transcribe</option>
                      <option value="later">Random later turn</option>
                    </select>
                  </label>
                )}
              </>
            )}
            <RelayLength length={length} count={count} />
            <div className="history-nav">
              <button disabled={starting} onClick={library}>
                History
              </button>
              <button
                className="primary"
                disabled={
                  starting ||
                  (mixed && topicMode === "custom" && (!topic.trim() || [...topic].length > 120))
                }
                onClick={start}
              >
                {starting ? "Connecting…" : "Start"}
              </button>
              <button disabled={starting} onClick={() => go("home")}>
                Back
              </button>
            </div>
          </>
        )}
        {screen === "library" && (
          <>
            {pageHeading("History")}
            <HistoryLine records={records} />
            <div className="archive-list">
              {records.length === 0 && <p>No completed games yet</p>}
              {records.map((r) => (
                <div className="history-entry" key={r.id}>
                  <button
                    onClick={async () => {
                      try {
                        replay(await api.open(r.id));
                        select(0);
                        setOriginalText(false);
                        go("replay");
                      } catch (e) {
                        fail(e);
                      }
                    }}
                  >
                    <span className="history-title">{r.title}</span>
                    <span className="history-count">
                      {r.length} turns
                      {(r.flowers ?? 0) + (r.eggs ?? 0) > 0 && (
                        <small className="feedback-summary">
                          Flowers {r.flowers ?? 0} · Eggs {r.eggs ?? 0}
                        </small>
                      )}
                    </span>
                    <time dateTime={r.date}>{new Date(r.date).toLocaleDateString("en")}</time>
                  </button>
                  <button onClick={() => setDeleting(r.id)}>Delete</button>
                </div>
              ))}
            </div>
            <button onClick={() => go(historyFrom.current)}>Back</button>
          </>
        )}
        {screen === "turn" && view && (
          <>
            <Rail count={view.length} at={view.address.step} />
            <p className="turn-language">
              <Icon name={view.role === "recognize" ? "listen" : "mic"} />
              Turn {view.address.step + 1} /{" "}
              {view.role === "recognize"
                ? "Listen in " + dialectLabel(view.audioDialect)
                : "Read in " + dialectLabel(view.dialect)}
            </p>
            {view.human ? (
              <div className="human-turn" key={view.address.step}>
                <h2>{view.role === "generate" ? "Read aloud" : "Write what you hear"}</h2>
                {view.role === "generate" ? (
                  <>
                    <blockquote>{view.source}</blockquote>
                    {prefs.backend === "local" && <p>Record between 0.2 and 40 seconds.</p>}
                    <Recorder
                      disabled={menu || busy}
                      volume={prefs.volume}
                      submit={(recording) => next({ recording })}
                    />
                  </>
                ) : (
                  <>
                    {view.recording && (
                      <AudioFile
                        id={view.address.game}
                        file={view.recording}
                        volume={prefs.volume}
                      />
                    )}
                    <textarea
                      placeholder="Type what you hear…"
                      aria-label="Transcript"
                      value={draft}
                      onChange={(e) => write(e.target.value)}
                    />
                    <button
                      disabled={!draft.trim() || busy}
                      onClick={() => next({ transcript: draft })}
                    >
                      Submit transcript
                    </button>
                  </>
                )}
              </div>
            ) : (
              view.status !== "error" && (
                <Waiting step={view.address.step} recognizing={view.role === "recognize"} />
              )
            )}
            {view.error && (
              <p role="alert">
                {view.error} {!view.human && <button onClick={() => next()}>Retry</button>}
              </p>
            )}
          </>
        )}
        {screen === "replay" && archive && move && (
          <>
            {pageHeading("Replay")}
            <Rail count={archive.moves.length} at={at} log={archive} select={select} />
            <dl className="comparison">
              <dt>Prompt</dt>
              <dd>{archive.prompt.text}</dd>
              <dt>Final</dt>
              <dd>{transcriptDisplay(archive.moves.at(-1)?.text ?? "", originalText)}</dd>
            </dl>
            <button
              className="transcript-switch"
              aria-pressed={originalText}
              onClick={() => setOriginalText(!originalText)}
            >
              {originalText ? "Show simplified Chinese" : "Show original transcript"}
            </button>
            <div className="replay-track" key={move.step}>
              <div className="cassette" aria-hidden="true">
                <i />
                <i />
              </div>
              <div className="track-tags" role="group" aria-label="Turn details">
                <strong>TRACK {String(at + 1).padStart(2, "0")}</strong>
                <span className="tag-dialect">{dialectLabel(move.seat.dialect)}</span>
                <span className="tag-role">{move.audio ? "Read" : "Listen"}</span>
                <span className="tag-player">{move.seat.human ? "Human" : "AI"}</span>
              </div>
              <div className="replay-output">
                {move.audio ? (
                  <AudioFile id={archive.id} file={move.audio} volume={prefs.volume} />
                ) : (
                  <div className="transcript-slot">
                    {prefs.subtitles ? (
                      <p id="detail">{transcriptDisplay(move.text ?? "", originalText)}</p>
                    ) : (
                      <details>
                        <summary>Show transcript</summary>
                        <p id="detail">{transcriptDisplay(move.text ?? "", originalText)}</p>
                      </details>
                    )}
                  </div>
                )}
              </div>
            </div>
            <FeedbackButtons
              key={"feedback-" + move.step}
              value={move.feedback}
              onChange={async (value, button) => {
                try {
                  replay(await api.feedback({ id: archive.id, step: move.step, value }));
                  if (value) reactToTrack(value, button, prefs.effects);
                } catch (e) {
                  fail(e);
                }
              }}
            />
            <button onClick={() => home("lobby")}>Play again</button>
          </>
        )}
      </section>
      {deleting && (
        <PauseMenu label="Delete replay" onResume={() => setDeleting("")}>
          <h3 className="delete-title">Delete this replay?</h3>
          <div className="delete-actions">
            <button autoFocus onClick={() => setDeleting("")}>
              Cancel
            </button>
            <button
              onClick={async () => {
                try {
                  listing(await api.deleteArchive(deleting));
                  setDeleting("");
                } catch (e) {
                  setDeleting("");
                  fail(e);
                }
              }}
            >
              Confirm
            </button>
          </div>
        </PauseMenu>
      )}
      {sub && (
        <section id="settings" className="active">
          {settingsPage}
        </section>
      )}
      {menu && !sub && (
        <PauseMenu onResume={resume}>
          {
            <>
              <h2>Paused</h2>
              <button className="primary" onClick={resume}>
                Resume
              </button>
              <button onClick={() => subpage(true)}>Settings</button>
              <button onClick={() => home("home")}>Main menu</button>
              <button onClick={() => api.exit()}>Quit</button>
            </>
          }
        </PauseMenu>
      )}
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
