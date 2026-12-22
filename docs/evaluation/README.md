# Speech relay evaluation

Use Node.js 24 and run `npm ci` from the repository root. The archived experiment used the speech providers at commit `5c1cc94`. Commit `c9dbc1d` added the history metrics used for the subsequent cross-check.

## Reproduce the published scores offline

```sh
node docs/evaluation/analyze.mjs
```

No model, network connection or API key is required. The script recomputes all 72 observations from the original strings and timings in `benchmark.json`, checks each row and compares the resulting groups and scorer probes with the archived values. It exits with an error on disagreement. If available, the application's history module also summarizes the six complete relays for each provider.

The raw fields are provider (`mode`), zero-based prompt index (`p`), starting dialect (`start`), one-based round (`t`), speaker and listener settings, input (`source`), transcript (`text`), TTS and ASR times in milliseconds, and the SHA-256 digest of the WAV (`hash`). The audio itself is not included. All prompts are built in. The other row fields are derived scores.

- `plan.mjs` defines the fixed schedule. M, C and S denote Mandarin, Cantonese and Sichuan–Chongqing speech.
- `first` pools 18 original inputs per provider. M, C and S each cover six first rounds.
- `R1` through `R4` follow the same six relays. Their initial observations also belong to `first`. The groups overlap.
- `all` contains 36 timings per provider. Multiply the mean for `chains` by four to obtain mean processing time for a full relay.
- Step and cumulative CER use different reference texts. The adjusted score aligns 180 and 800 with the Chinese forms used in the test set. The keyword scorer uses the original transcripts. The separate edit probes cover all 25 built-in prompts.

## Collect a new run (optional)

Use a fresh checkout for a separate run. Start the local TTS and ASR services as described in the backend README. Set `DASHSCOPE_API_KEY` in the environment or the untracked root `.env` file. Cloud calls may incur charges.

```sh
node docs/evaluation/live.mjs local cloud
node docs/evaluation/analyze.mjs --live
```

Collection skips completed rounds in `live/`. Keep the checkpoint files and attempt counters together when resuming. A full run uses 36 synthesis and 36 recognition requests per provider. The cloud collector limits attempts to 40 per stage per checkpoint directory. The live analysis requires both providers and writes `benchmark.local.json`, leaving the published benchmark unchanged. Fresh outputs and latency can vary.
