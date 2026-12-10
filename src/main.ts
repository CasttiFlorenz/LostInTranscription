import { app, BrowserWindow, ipcMain, session } from "electron";
import { join, dirname } from "node:path";
import { readFile, writeFile, mkdir, rename, readdir, cp, rm, realpath } from "node:fs/promises";

import { randomInt, randomUUID, createHash } from "node:crypto";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { Bailian } from "./bailian.ts";
import { Host, archives, openArchive } from "./host.ts";
import type { Address,Options,Submission } from "./host.ts";
import {withCredential} from "./credential.ts";
import {localWeights} from "./provider.ts";
import {backendOptions} from "./options.ts";
import type {BackendOptions} from "./options.ts";
import {serviceBase} from "./region.ts";
import {offlineProvider} from "./offline.ts";
import {dialects} from "./lineup.ts";

const demo=process.argv.includes("--offline-demo");
const lab=process.argv.includes("--acceptance") && demo;
if(lab){
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
  app.commandLine.appendSwitch("remote-debugging-port","19347");
  if(process.env.LIT_TEST_DATA)app.setPath("userData",process.env.LIT_TEST_DATA);
}
let host:Host|undefined, win:BrowserWindow, mock:Awaited<ReturnType<typeof offlineProvider>>|undefined;
let env:Record<string,string|undefined>={};
const configPath=process.env.LIT_ENV_FILE||join(app.isPackaged?require("node:path").dirname(process.execPath):app.getAppPath(),".env");
async function loadConfig(){
  let file={};try{file=parseEnv(await readFile(configPath,"utf8"))}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e}
  env={...process.env,...file};
}
const page=pathToFileURL(join(__dirname,"index.html")).href;
const defaults={volume:80,music:24,effects:60,large:false,subtitles:true,pool:[...dialects],backend:"cloud",cloud:{} as Partial<BackendOptions>};
let settings={...defaults};
const store=()=>join(app.getPath("userData"),"games");
function provider(){
  if(settings.backend==="local")throw Error("本地推理待接入："+[localWeights.tts,...Object.values(localWeights.asr)].join("、"));
  if(demo)return mock!.provider;
  const key=env.DASHSCOPE_API_KEY||"";
  if(!key||key.startsWith("sk-sp-"))throw Error("请输入标准百炼密钥");
  const options=backendOptions(env,settings.cloud);
  if(options.BAILIAN_TTS_MODEL!=="qwen-audio-3.1-tts-flash"&&settings.pool.some(d=>!dialects.slice(0,3).includes(d)))throw Error("扩展方言需要 3.1 Flash 方言预设");
  const missing=settings.pool.filter(d=>d==="粤语"?!options.BAILIAN_VOICE_YUE:d==="川渝话"?!options.BAILIAN_VOICE_CHUAN:false);
  if(missing.length)throw Error("请先在百炼环境文件配置"+missing.join("、")+"的音色 ID，再开始游戏");
  return new Bailian({key,base:serviceBase(options.BAILIAN_REGION,options.BAILIAN_WORKSPACE_ID),
    asrModel:options.BAILIAN_ASR_MODEL||"qwen-audio-3.1-asr-flash",
    ttsModel:options.BAILIAN_TTS_MODEL||"qwen-audio-3.1-tts-flash",voices:{
      "普通话":options.BAILIAN_VOICE_ZH||"longanhuan_v3.1","粤语":options.BAILIAN_VOICE_YUE||"","川渝话":options.BAILIAN_VOICE_CHUAN||""}});
}
function register(){
  const methods:Record<string,(arg:any)=>unknown>={
    settings:()=>({settings:{...settings,cloud:backendOptions(env,settings.cloud)},demo,configured:!!(env.DASHSCOPE_API_KEY)}),
    saveSettings:async arg=>{
      const next={...settings,...arg};delete next.key;
      if(!Array.isArray(next.pool)||new Set(next.pool).size<2||next.pool.some((d:any)=>!dialects.includes(d))||
        !["cloud","local"].includes(next.backend))throw Error("配置无效");
      const cloud=backendOptions(env,next.cloud);
      for(const value of Object.values(cloud))if(typeof value!=="string"||value.length>180||value.startsWith("sk-")||/[\r\n]/.test(value))throw Error("模型参数或音色 ID 格式无效");
      serviceBase(cloud.BAILIAN_REGION,cloud.BAILIAN_WORKSPACE_ID);
      if(arg.key){
        if(demo)throw Error("离线演示无需密钥，请从 Play.cmd 启动 API 模式");
        let content="";
        try{content=await readFile(configPath,"utf8")}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e}
        const nextFile=withCredential(content,arg.key);
        const temp=configPath+"."+randomUUID()+".tmp";
        await writeFile(temp,nextFile,{mode:0o600});await rename(temp,configPath);await loadConfig();
      }
      settings={cloud,music:Math.min(100,Math.max(0,Number(next.music))),volume:Math.min(100,Math.max(0,Number(next.volume))),effects:Math.min(100,Math.max(0,Number(next.effects))),
        large:!!next.large,subtitles:!!next.subtitles,pool:next.pool,backend:next.backend};
      const target=join(app.getPath("userData"),"settings.json"),temp=target+randomUUID();
      await writeFile(temp,JSON.stringify(settings));await rename(temp,target);return settings;
    },
    start:async(arg:Pick<Options,"mixed"|"length"|"seed"|"shuffled">)=>{
      if(!demo)await loadConfig();
      const service=provider();host?.cancel();
      host=new Host(store(),service,{pool:settings.pool,length:arg.length,mixed:arg.mixed,shuffled:arg.shuffled===true,seed:lab?arg.seed??1:randomInt(0x7fffffff),
        mode:demo?"offline-demo":"cloud",promptIndex:demo?0:undefined});return host.view()
    },
    advance:({address,submission}:{address:Address;submission:Submission})=>host?.advance(address,submission),
    pause:()=>{host?.pause();return host?.view()},resume:()=>{host?.resume();return host?.view()},
    cancel:()=>{host?.cancel();host=undefined},exit:()=>win.close(),
    deleteArchive:async(id:string)=>{
      await openArchive(store(),id);
      const root=await realpath(store()),target=await realpath(join(root,id));
      if(dirname(target)!==root||target!==join(root,id))throw Error("回放路径无效");
      await rm(target,{recursive:true});
      return archives(store());
    },
    list:()=>archives(store()),open:(id:string)=>openArchive(store(),id),
    audio:async({id,file}:{id:string;file:string})=>{
      const log=host?.log.id===id?host.log:await openArchive(store(),id);
      if(!log.moves.some(m=>m.audio===file)||!/^step-\d+-[0-9a-f-]+\.wav$/.test(file))throw Error("音频不存在");
      return new Uint8Array(await readFile(join(store(),id,file)))
    }
  };
  if(lab)methods.captureHashes=()=>mock!.events.filter(e=>e.bytes).map(e=>createHash("sha256").update(e.bytes!).digest("hex"));
  for(const [name,fn] of Object.entries(methods))ipcMain.handle("lit:"+name,(event,arg)=>{
    if(event.senderFrame?.url!==page)throw Error("页面来源无效");return fn(arg)
  });
}
app.whenReady().then(async()=>{
  await mkdir(app.getPath("userData"),{recursive:true});
  try{Object.assign(settings,JSON.parse(await readFile(join(app.getPath("userData"),"settings.json"),"utf8")))}catch{}
  settings.pool=settings.pool.filter(d=>dialects.includes(d));
  if(settings.pool.length<2)settings.pool=[...new Set([...settings.pool,...dialects.slice(0,2)])];
  // Upgrade saved factory presets once, preserving custom models and voices.
  if(settings.cloud.BAILIAN_TTS_MODEL==="qwen-audio-3.0-tts-plus"){
    settings.cloud.BAILIAN_TTS_MODEL="qwen-audio-3.1-tts-flash";
    if(settings.cloud.BAILIAN_VOICE_ZH==="longanhuan_v3.6")settings.cloud.BAILIAN_VOICE_ZH="longanhuan_v3.1";
    settings.cloud.BAILIAN_VOICE_YUE||="longanhuan_v3.1";settings.cloud.BAILIAN_VOICE_CHUAN||="longanhuan_v3.1";
  }
  if(settings.cloud.BAILIAN_ASR_MODEL==="qwen-audio-3.0-asr-flash")settings.cloud.BAILIAN_ASR_MODEL="qwen-audio-3.1-asr-flash";
  if(demo)mock=await offlineProvider(join(__dirname,"samples"));
  else await loadConfig();
  const marker=join(app.getPath("userData"),"examples-installed");
  try{await readFile(marker)}catch(e){
    if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;
  for(const id of await readdir(join(__dirname,"examples"))){await cp(join(__dirname,"examples",id),join(store(),id),{recursive:true,force:false})}
    await writeFile(marker,"1");
  }
  register();
  win=new BrowserWindow({width:1280,height:830,minWidth:770,minHeight:590,show:!lab,autoHideMenuBar:true,
    webPreferences:{preload:join(__dirname,"preload.cjs"),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  win.webContents.on("will-navigate",(e,url)=>{if(url!==page)e.preventDefault()});
  session.defaultSession.setPermissionRequestHandler((wc,permission,cb,details)=>cb(wc===win.webContents&&permission==="media"&&
    details.requestingUrl.startsWith(page)&&("mediaTypes" in details)&&!details.mediaTypes?.includes("video")));
  await win.loadURL(page);
}).catch(error=>{console.error(error.message);app.exit(1)});
app.on("window-all-closed",()=>{host?.cancel();mock?.close();app.quit()});
