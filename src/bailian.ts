import { Buffer } from "node:buffer";
import {dialectHints} from "./lineup.ts";
import type { Dialect } from "./lineup.ts";

export interface CloudConfig {
  base: string;
  key: string;
  asrModel: string;
  ttsModel: string;
  voices: Partial<Record<Dialect,string>>;
}

export const paths = {
  tts: "/api/v1/services/audio/tts/SpeechSynthesizer",
  asr: "/api/v1/services/aigc/multimodal-generation/generation"
};

export function textValue(value: unknown, stage: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(stage + "返回空文本");
  return value.trim();
}

export function wavRate(bytes: Buffer): number {
  if (bytes.toString("ascii",0,4)!=="RIFF" || bytes.toString("ascii",8,12)!=="WAVE")
    throw new Error("音频格式无效，请重新录制 WAV");
  let rate=0, hasData=false;
  for(let offset=12;offset+8<=bytes.length;){
    const size=bytes.readUInt32LE(offset+4), start=offset+8;
    if(start+size>bytes.length)throw new Error("音频下载不完整");
    const tag=bytes.toString("ascii",offset,offset+4);
    if(tag==="fmt " && size>=16) rate=bytes.readUInt32LE(start+4);
    if(tag==="data" && size>0)hasData=true;
    offset=start+size+(size%2);
  }
  if(!rate||!hasData)throw new Error("音频缺少采样信息或内容");
  return rate;
}

// DashScope can finalize the HTTP body while retaining its streaming PCM length markers.
export function finalizeWav(bytes:Buffer){
  if(bytes.length>44 && bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,16)==="WAVEfmt " &&
    bytes.readUInt32LE(4)===0x7fffffbf && bytes.readUInt32LE(16)===16 &&
    bytes.readUInt16LE(20)===1 && bytes.toString("ascii",36,40)==="data" && bytes.readUInt32LE(40)===0x7fffff9b){
    const frame=bytes.readUInt16LE(32),length=bytes.length-44;
    if(!frame||length%frame!==0)throw new Error("音频采样帧不完整");
    bytes.writeUInt32LE(bytes.length-8,4);bytes.writeUInt32LE(length,40);
  }
  wavRate(bytes);
  return bytes;
}

export class Bailian {
  config: CloudConfig;
  offlineOrigin?: string;
  timeoutMs: number;
  transport: typeof fetch;
  constructor(config: CloudConfig, offlineOrigin?: string, timeoutMs=60000, transport:typeof fetch=fetch){
    this.transport=transport;
    this.config=config;this.offlineOrigin=offlineOrigin;this.timeoutMs=timeoutMs;
    if(offlineOrigin && new URL(offlineOrigin).hostname!=="127.0.0.1")throw new Error("模拟服务必须监听本机");
  }
  private async request(url:string, signal:AbortSignal, body?:unknown){
    const target=new URL(url);
    if(this.offlineOrigin ? target.origin!==this.offlineOrigin : target.protocol!=="https:")
      throw new Error("禁止此网络目标");
    if(body!==undefined && target.origin!==new URL(this.config.base).origin)throw new Error("模型地址不匹配");
    const headers:Record<string,string>={};
    if(body!==undefined){
      if(!this.config.key || this.config.key.startsWith("sk-sp-"))throw new Error("请配置标准百炼工作空间密钥");
      headers.Authorization="Bearer "+this.config.key;
      headers["Content-Type"]="application/json";
    }
    if(body!==undefined && target.pathname===paths.asr)headers["X-DashScope-SSE"]="disable";
    const response=await this.transport(target,{method:body===undefined?"GET":"POST",headers,
      body:body===undefined?undefined:JSON.stringify(body),redirect:"error",
      signal:AbortSignal.any([signal,AbortSignal.timeout(this.timeoutMs)])}).catch(error=>{if(error.name==="TimeoutError")throw new DOMException("请求超时，请重试","TimeoutError");throw error});
    if(!response.ok){
      if(body===undefined && [403,404,410].includes(response.status))throw new Error("音频链接已过期");
      if(response.status===429)throw new Error("请求限流，请稍后重试");
      if([401,403].includes(response.status))throw new Error("凭据或模型权限无效");
      const data=await response.json().catch(()=>({}));
      const code=String(data.code??data.error?.code??"");
      const safeToken=(value:unknown)=>typeof value==="string"&&/^[a-zA-Z0-9._-]{1,100}$/.test(value)&&!value.startsWith("sk-")?value:"";
      const field=safeToken(data.error?.param??data.param);
      const requestId=safeToken(data.request_id??response.headers.get("x-request-id"));
      const details=[safeToken(code),field&&"参数 "+field,requestId&&"请求编号 "+requestId].filter(Boolean);
      const detail=details.length?" ("+details.join("，")+")":"";
      const stage=target.pathname===paths.tts?"语音合成":target.pathname===paths.asr?"语音识别":"音频下载";
      throw new Error(stage+"失败 HTTP "+response.status+detail);
    }
    return response;
  }
  private async json(path:string,body:unknown,signal:AbortSignal){
    const response=await this.request(this.config.base+path,signal,body);
    return response.json();
  }
  async synthesize(text:string,dialect:Dialect,signal:AbortSignal){
    const flash=this.config.ttsModel==="qwen-audio-3.1-tts-flash";
    const voice=this.config.voices[dialect]||(flash?"longanlingxin_v3.1":"");
    if(!voice)throw new Error("请配置"+dialect+"音色");
    const result=await this.json(paths.tts,{model:this.config.ttsModel,input:{
      text,voice,format:"wav",sample_rate:24000,...(flash?(dialect==="普通话"?{}:{language_hints:[dialectHints[dialect]]}):{instruction:"请用"+(dialect==="川渝话"?"四川话":dialect)+"自然朗读。"})
    }},signal);
    return textValue(result.output?.audio?.url,"语音合成");
  }
  async download(url:string,signal:AbortSignal){
    const target=new URL(url);
    if(!this.offlineOrigin && target.protocol==="http:")target.protocol="https:";
    const response=await this.request(target.href,signal);
    const bytes=Buffer.from(await response.arrayBuffer());
    return finalizeWav(bytes);
  }
  async recognize(bytes:Buffer,signal:AbortSignal,dialect?:Dialect){
    const result=await this.json(paths.asr,{model:this.config.asrModel,input:{messages:[...(dialect?[{role:"user",content:[{type:"input_text",text:"请按"+dialect+"听写接下来的录音。"}]}]:[]),{
      role:"user",content:[{type:"input_audio",input_audio:{data:"data:audio/wav;base64,"+bytes.toString("base64")}}]
    }]},parameters:{format:"wav",sample_rate:wavRate(bytes)}},signal);
    return textValue(result.output?.text??result.output?.sentence?.text,"识别");
  }
}
