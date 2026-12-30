# Speech relay evaluation

Use Node.js 24 and run `npm ci` from the repository root. The archived experiment used the speech providers at commit `5c1cc94`. Commit `c9dbc1d` added the history metrics used for the subsequent cross-check.

## Reproduce the published scores offline

```sh
node docs/evaluation/analyze.mjs
```

No model, network connection or API key is required. The script recomputes all 72 observations from the original strings and timings in `benchmark.json`, checks each row and compares the resulting groups and scorer probes with the archived values. It exits with an error on disagreement. If available, the application's history module also summarizes the six complete relays for each provider.

The raw fields are provider (`mode`), zero-based prompt index (`p`), starting dialect (`start`), one-based round (`t`), speaker and listener settings, input (`source`), transcript (`text`), TTS and ASR times in milliseconds, and the SHA-256 digest of the WAV (`hash`). The audio itself is not included. All prompts are built in. The other row fields are derived scores.

## Language constraint ablation

The original `benchmark.json` remains the published automatic-detection baseline. This new experiment uses local models only. It does not call paid cloud APIs.

In the desktop application's local AI settings, recognition can use automatic detection (`auto`) or the language declared by the previous speaker (`known`). Auto is the default. Known uses the preceding speaker's declared dialect, including with shuffled listener seats. Mandarin and Sichuan–Chongqing speech map to Chinese, and Cantonese maps to Cantonese. A human speaker can depart from the declared dialect.

Restart ASR from this repository's updated `backend/relay_http/start.sh` before collecting data. Its health response must include `language_modes: ["auto", "known"]`. Older services are rejected for constrained recognition.

```sh
node docs/evaluation/ablation.mjs run
node docs/evaluation/ablation.mjs analyze
```

The script first synthesizes 18 original prompt/dialect pairs once each. Both recognizer settings receive identical WAV bytes. Recognition order alternates by sample. It then continues six four-round relays per setting, reusing the matching first-round outputs. Later inputs can differ between conditions. Collection requires 54 TTS and 72 ASR calls, executed serially. It makes 84 output records because 12 first-round records also serve as relay round one.

The ignored `docs/evaluation/ablation/` directory stores WAV files, checksums, transcripts, timings and a manifest. Restarting the same command resumes completed checkpoints. Do not edit the files while collecting. Analysis writes `summary.json`, including matched-audio CER, per-dialect scores, keyword retention, and round-by-round cumulative and step CER.

Optional argument three selects a new output directory for a separate replication. Both commands must use the same directory. `LOCAL_TTS_BASE_URL` and `LOCAL_ASR_BASE_URL` can override the local endpoints. Auto and known chains are collected sequentially, so latency comparisons can be affected by collection time and system load. ASR timing in known mode includes a small health capability check. Record model revisions and device conditions when reporting fresh results.

Raw audio is retained for this experiment. An old waveform digest alone cannot reconstruct the original benchmark's audio, so its first-round results should not be presented as a matched-audio ablation against this new run.


- `plan.mjs` defines the fixed schedule. M, C and S denote Mandarin, Cantonese and Sichuan–Chongqing speech.
- `first` pools 18 original inputs per provider. M, C and S each cover six first rounds.
- `R1` through `R4` follow the same six relays. Their initial observations also belong to `first`. The groups overlap.
- `all` contains 36 timings per provider. Multiply the mean for `chains` by four to obtain mean processing time for a full relay.
- Step and cumulative CER use different reference texts. The adjusted score aligns 180 and 800 with the Chinese forms used in the test set. The keyword scorer uses the original transcripts. The separate edit probes cover all 25 built-in prompts.

## Collect a new run (optional)

Use a fresh checkout for a separate run. Start the local TTS and ASR services as described in the backend README. Set `DASHSCOPE_API_KEY` in the environment or the untracked root `.env` file. Cloud calls may incur charges. The live collector uses the shared Beijing endpoint and default local ports, independently of desktop settings.

```sh
node docs/evaluation/live.mjs local cloud
node docs/evaluation/analyze.mjs --live
```

Collection skips completed rounds in `live/`. Keep the checkpoint files and attempt counters together when resuming. A full run uses 36 synthesis and 36 recognition requests per provider. The cloud collector limits attempts to 40 per stage per checkpoint directory. The live analysis requires both providers and writes `benchmark.local.json`, leaving the published benchmark unchanged. Fresh outputs and latency can vary.
