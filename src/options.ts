export const backendFields = {
  BAILIAN_REGION: "Region",
  BAILIAN_WORKSPACE_ID: "Workspace ID (leave blank for shared endpoint)",
  BAILIAN_TTS_MODEL: "TTS model",
  BAILIAN_ASR_MODEL: "ASR model",
  BAILIAN_VOICE_ZH: "Mandarin voice",
  BAILIAN_VOICE_YUE: "Cantonese voice",
  BAILIAN_VOICE_CHUAN: "Sichuanese voice",
};
export type BackendOptions = Record<keyof typeof backendFields, string>;
// A blank saved workspace ID explicitly selects the shared endpoint.
export function backendOptions(
  env: Record<string, string | undefined>,
  saved: Partial<BackendOptions> = {},
): BackendOptions {
  const defaults: BackendOptions = {
    BAILIAN_REGION: "cn-beijing",
    BAILIAN_WORKSPACE_ID: "",
    BAILIAN_TTS_MODEL: "qwen-audio-3.1-tts-flash",
    BAILIAN_ASR_MODEL: "qwen-audio-3.1-asr-flash",
    BAILIAN_VOICE_ZH: "longanhuan_v3.1",
    BAILIAN_VOICE_YUE: "longanhuan_v3.1",
    BAILIAN_VOICE_CHUAN: "longanhuan_v3.1",
  };
  for (const k of Object.keys(defaults) as (keyof BackendOptions)[])
    defaults[k] = saved[k] ?? env[k] ?? defaults[k];
  return defaults;
}
