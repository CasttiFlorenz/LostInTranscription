export const backendFields={
 BAILIAN_REGION:"地域",BAILIAN_WORKSPACE_ID:"空间 ID（共享地址留空）",
 BAILIAN_TTS_MODEL:"合成模型",BAILIAN_ASR_MODEL:"识别模型",
 BAILIAN_VOICE_ZH:"普通话音色",BAILIAN_VOICE_YUE:"粤语音色",BAILIAN_VOICE_CHUAN:"川渝话音色"
};
export type BackendOptions=Record<keyof typeof backendFields,string>;
export function backendOptions(env:Record<string,string|undefined>,saved:Partial<BackendOptions>={}):BackendOptions{
 const defaults:BackendOptions={BAILIAN_REGION:"cn-beijing",BAILIAN_WORKSPACE_ID:"",BAILIAN_TTS_MODEL:"qwen-audio-3.1-tts-flash",BAILIAN_ASR_MODEL:"qwen-audio-3.1-asr-flash",BAILIAN_VOICE_ZH:"longanhuan_v3.1",BAILIAN_VOICE_YUE:"longanhuan_v3.1",BAILIAN_VOICE_CHUAN:"longanhuan_v3.1"};
 for(const k of Object.keys(defaults) as (keyof BackendOptions)[])defaults[k]=saved[k]??env[k]??defaults[k];
 return defaults;
}
