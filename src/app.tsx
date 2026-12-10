import React,{useState,useEffect,useRef} from "react";
import {createRoot} from "react-dom/client";
import {Player,Recorder,urlFor} from "./media";
import {mandarinResult} from "./judge";
import {dialects} from "./lineup";
import type {Dialect} from "./lineup";
import type {Host,Archive,Submission} from "./host";
import {backendFields} from "./options";
import type {BackendOptions} from "./options";
import {useMusic,reactionSound,buttonSound} from "./sound";
type View=ReturnType<Host["view"]>;
type Settings={cloud:BackendOptions;volume:number;effects:number;music:number;large:boolean;subtitles:boolean;pool:Dialect[];backend:string};
type RecordInfo={id:string;date:string;title:string;length:number};
declare global {interface Window {game:{
 settings():Promise<{settings:Settings;demo:boolean;configured:boolean}>;saveSettings(s:Settings&{key?:string}):Promise<Settings>;
 start(o:{length:number;mixed:boolean;shuffled:boolean}):Promise<View>;advance(o:{address:View["address"];submission:Submission}):Promise<View>;
 pause():Promise<View>;resume():Promise<View>;cancel():Promise<void>;exit():Promise<void>;
 deleteArchive(id:string):Promise<RecordInfo[]>;list():Promise<RecordInfo[]>;open(id:string):Promise<Archive>;audio(o:{id:string;file:string}):Promise<Uint8Array>
}}}
const api=window.game;
function AudioFile({id,file,volume}:{id:string;file:string;volume:number}){
 const [url,setUrl]=useState(""),[error,setError]=useState("");
 useEffect(()=>{let active=true,owned="";setUrl("");setError("");api.audio({id,file}).then(bytes=>{
 if(active){owned=urlFor(bytes);setUrl(owned)}}).catch(()=>{if(active)setError("音频读取失败")});return()=>{active=false;if(owned)URL.revokeObjectURL(owned)}},[id,file]);
 if(url)return <Player src={url} volume={volume}/>;
 if(error)return <p role="alert">{error}</p>;
 return <div className="transport audio-placeholder" role="status" aria-label="正在读取音频">
   <i/><i/><span/>
 </div>;
}
function Soundscape(){
 return <div className="soundscape" aria-hidden="true"><div className="disc-grooves"/><svg viewBox="0 0 1200 220" preserveAspectRatio="none">
 {Array.from({length:7},(_,i)=><path key={i} d={`M-40 ${84+i*8} C180 ${-12+i*12} 315 ${230-i*9} 510 ${105+i*5} S840 ${-45+i*14} 1240 ${126+i*7}`}/>)}</svg>
 {[0,1,2,3,4].map(i=><i key={i} style={{left:[7,22,51,78,91][i]+"%",top:[27,74,14,65,36][i]+"%",animationDelay:i*-.8+"s"}}/>)}</div>
}
function Tape({label}:{label:string}){
 return <div className="tape" aria-hidden="true"><div className="label"><i>{label}</i><div className="spools"><b/><span/><b/></div></div><div className="base"/></div>
}
function Waiting({recognizing,step}:{recognizing:boolean;step:number}){
 return <div className="signal-stage" data-receiving={recognizing} role="status">
   <div className="signal-rings" aria-hidden="true"/>
   <div className="equalizer" aria-hidden="true">{Array.from({length:23},(_,i)=>
     <i key={i} style={{animationDelay:(i%7)*-.17+"s",height:12+36*Math.abs(Math.sin(i*.58))+"px"}}/>
   )}<span key={step} className="relay-glint" aria-hidden="true"/><span aria-hidden="true" className={recognizing?"scan-carriage":"transmit-pulse"}/></div>
   <h2 className="waiting">waiting</h2>
 </div>
}
function Rail({count,at,log,select}:{count:number;at:number;log?:Archive;select?:(i:number)=>void}){
 return <div className="topline"><div id="rail" style={{"--seats":count,"--stop":at} as React.CSSProperties}><span className="handoff" aria-hidden="true"><i/></span><ol className="rail">{Array.from({length:count},(_,i)=>{
 const label=<><b>{i+1}{i===at&&<i className="node-flare" aria-hidden="true"/>}</b><em>{i%2?"识别":"生成"}</em>{log&&<small>{log.seats[i].dialect}</small>}</>;
 return <li key={i} aria-current={i===at?"step":undefined} className={i===at?"now":i<at?"done":""}>{select?<button className="node" onClick={()=>select(i)}>{label}</button>:label}</li>})}</ol></div><span id="phase">{at+1} / {count}</span></div>
}
function PauseMenu({children,onResume,label="游戏菜单"}:{children:React.ReactNode;onResume:()=>void;label?:string}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close()},[]);
 return <dialog ref={dialog} className="panel-menu" aria-label={label} onCancel={e=>{e.preventDefault();onResume()}}>{children}</dialog>
}
function Reactions({volume}:{volume:number}){
 const [shot,setShot]=useState<{n:number;flower:boolean}|null>(null);
 const toss=(flower:boolean)=>{reactionSound(flower,volume);setShot(last=>({n:(last?.n??0)+1,flower}))};
 return <div className="reactions"><button aria-label="献花" onClick={()=>toss(true)}>🌷</button><button aria-label="丢鸡蛋" onClick={()=>toss(false)}>🥚</button>
 {shot&&<div key={shot.n} aria-hidden="true" className={"throw-effect "+(shot.flower?"bouquet":"egg")} onAnimationEnd={e=>{if(e.target===e.currentTarget)setShot(null)}}><span>{shot.flower?"💐":"🥚"}</span><i>{shot.flower?"🌸　🌸　🌸":""}</i>{Array.from({length:16},(_,i)=><b key={i} style={{"--dx":Math.cos(i*Math.PI/8)*(100+40*(i%3))+"px","--dy":Math.sin(i*Math.PI/8)*90-50+"px","--rot":i*33+"deg"} as React.CSSProperties}>{shot.flower?(i%2?"🌸":"🌺"):""}</b>)}</div>}</div>
}
function App(){
 const [screen,page]=useState("home"),[prefs,configure]=useState<Settings|null>(null),[demo,setDemo]=useState(false),[configured,setConfigured]=useState(false);
 const [error,report]=useState(""),[length,count]=useState(6),[mixed,mode]=useState(true),[menu,overlay]=useState(false),[sub,subpage]=useState(false);
 const [view,update]=useState<View|null>(null),[archive,replay]=useState<Archive|null>(null),[at,select]=useState(0),[records,listing]=useState<RecordInfo[]>([]),[draft,write]=useState("");
 const [replaceKey,setReplaceKey]=useState(false);
 const keyInput=useRef<HTMLInputElement>(null);
 const [shuffled,setShuffled]=useState(false);
 const [deleting,setDeleting]=useState("");
 useMusic(["turn","replay"].includes(screen)?0:prefs?.music??0);
 const token=useRef(0),lock=useRef(false),[busy,working]=useState(false);
 useEffect(()=>{
   const syncVisibility=()=>document.documentElement.toggleAttribute("data-window-hidden",document.hidden);
   syncVisibility();
   document.addEventListener("visibilitychange",syncVisibility);
   return ()=>{
     document.removeEventListener("visibilitychange",syncVisibility);
     document.documentElement.removeAttribute("data-window-hidden");
   };
 },[]);
 function fail(e:unknown){report(String(e instanceof Error?e.message:e).replace(/^Error invoking remote method.*?Error: /,""))}
 useEffect(()=>{api.settings().then(v=>{configure(v.settings);setDemo(v.demo);setConfigured(v.configured)}).catch(fail)},[]);
 function invalidate(){token.current++;lock.current=false;working(false)}
 async function next(submission:Submission={}){
 if(!view||lock.current)return;const version=token.current;lock.current=true;working(true);
 try{const v=await api.advance({address:view.address,submission});if(version!==token.current)return;
 update(v);if(v.address.step!==view.address.step)write("");if(v.archive){replay(v.archive);select(0);page("replay")}}
 catch(e){if(version===token.current)fail(e)}finally{if(version===token.current){lock.current=false;working(false)}}
 }
 useEffect(()=>{if(screen==="turn"&&!menu&&view?.status==="ready"&&!view.human){const t=setTimeout(()=>void next(),550);return()=>clearTimeout(t)}},[screen,menu,view]);
 function go(s:string){setDeleting("");setReplaceKey(false);report("");page(s)}
 async function start(){try{const v=await api.start({length,mixed,shuffled});invalidate();write("");update(v);go("turn")}catch(e){fail(e)}}
 async function toggleMenu(){invalidate();document.querySelectorAll("audio").forEach(a=>a.pause());overlay(true);if(screen==="turn")update(await api.pause())}
 async function resume(){if(screen==="turn")update(await api.resume());overlay(false);subpage(false)}
 async function home(s:string){invalidate();await api.cancel();update(null);replay(null);overlay(false);subpage(false);go(s)}
 async function save(){if(!prefs)return;try{const key=keyInput.current?.value.trim();configure(await api.saveSettings({...prefs,pool:prefs.pool.filter(d=>prefs.backend==="cloud"&&prefs.cloud.BAILIAN_TTS_MODEL==="qwen-audio-3.1-tts-flash"||dialects.slice(0,3).includes(d)),key}));if(key){setConfigured(true);if(keyInput.current)keyInput.current.value=""}if(sub){subpage(false);report("")}else go("home")}catch(e){fail(e)}}
 async function library(){try{listing(await api.list());go("library")}catch(e){fail(e)}}
 if(!prefs)return <main>{error||"载入中"}</main>;
 const change=(p:Partial<Settings>)=>configure({...prefs,...p});
 const heading=(s:string)=><div className="page-title"><h2>{s}</h2></div>;
 const settings=<>{(["volume","effects","music"] as const).map((k,i)=><label key={k} className="field">{["播放音量","界面音效","背景音乐"][i]} <input type="range" min="0" max="100" value={prefs[k]} onChange={e=>change({[k]:+e.target.value})}/>{prefs[k]}</label>)}<label className="field">大字模式<input type="checkbox" checked={prefs.large} onChange={e=>change({large:e.target.checked})}/></label><label className="field">回放显示识别字幕<input type="checkbox" checked={prefs.subtitles} onChange={e=>change({subtitles:e.target.checked})}/></label><button onClick={save}>保存设置</button></>;
 const settingsPage=<div className="grid"><div className="side">{heading("游戏设置")}<Tape label="Sound check"/></div><div className="paper">{settings}</div></div>;
 const move=archive?.moves[at];
 return <main className={prefs.large?"large":""} onClick={e=>{if((e.target as HTMLElement).closest("button"))buttonSound(prefs.effects)}}>
 {!sub&&(screen==="turn"||screen==="replay")&&<button className="gear" aria-label="游戏菜单" onClick={toggleMenu}>⚙</button>}
 {["home","lobby","turn","replay"].includes(screen)&&!sub&&<Soundscape/>}<section hidden={sub} key={screen} id={screen} className={"active "+(["home","settings","config"].includes(screen)?"":"stage")}>
 {screen==="home"&&<div className="grid"><div className="side"><h1>Lost in<br/>Transcription</h1><p className="intro">A Dialect Telephone Game</p><Tape label="Side A Relay"/></div><div className="paper stack"><button className="primary" onClick={()=>go("lobby")}>开始游戏</button><button onClick={()=>go("settings")}>设置</button><button onClick={()=>go("config")}>AI 玩家配置</button></div></div>}
 {screen==="settings"&&settingsPage}
 {screen==="config"&&<div className="grid"><div className="side">{heading("AI 玩家配置")}<Tape label="Voice cast"/></div><div className="paper console"><label>运行方式 <select value={prefs.backend} onChange={e=>change({backend:e.target.value})}><option value="cloud">百炼 API</option><option value="local">本地小模型</option></select></label>{prefs.backend==="local"?<p>待接入 M5-TTS、Paraformer-zh、Conformer-Yue 和 Paraformer-large-Chuan</p>:<label>百炼 API Key{configured&&!replaceKey&&!demo?<span className="saved-key"><span aria-label="当前密钥">••••••••</span><button type="button" onClick={()=>setReplaceKey(true)}>更换</button></span>:<input ref={keyInput} type="password" disabled={demo} autoComplete="off" placeholder={demo?"离线演示":configured?"已配置，留空保留":"输入或粘贴密钥"}/>}</label>}{prefs.backend==="cloud"&&<details className="routing"><summary>模型、音色与接入地址</summary><button type="button" onClick={()=>change({cloud:{...prefs.cloud,BAILIAN_TTS_MODEL:"qwen-audio-3.1-tts-flash",BAILIAN_VOICE_ZH:"longanhuan_v3.1",BAILIAN_VOICE_YUE:"longanhuan_v3.1",BAILIAN_VOICE_CHUAN:"longanhuan_v3.1"}})}>使用 3.1 Flash 方言预设</button><div className="routing-grid">{(Object.keys(backendFields) as (keyof BackendOptions)[]).map(k=><label key={k}>{backendFields[k]}<input value={prefs.cloud[k]} placeholder={k.includes("VOICE")?"填写兼容音色 ID":""} onChange={e=>change({cloud:{...prefs.cloud,[k]:e.target.value.trim()}})}/></label>)}</div></details>}<h3>可参与方言</h3><div className="row">{(prefs.backend==="cloud"&&prefs.cloud.BAILIAN_TTS_MODEL==="qwen-audio-3.1-tts-flash"?dialects:dialects.slice(0,3)).map(d=><label key={d}><input type="checkbox" checked={prefs.pool.includes(d)} onChange={e=>change({pool:e.target.checked?[...prefs.pool,d]:prefs.pool.filter(x=>x!==d)})}/>{d}</label>)}</div><p><button className="primary" onClick={save}>保存配置</button></p></div></div>}
 {screen==="lobby"&&<>{heading("开局准备")}<label className="field">游戏模式<select value={String(mixed)} onChange={e=>mode(e.target.value==="true")}><option value="true">人机混合</option><option value="false">全 AI</option></select></label><label className="field">识别语言<select value={shuffled?"shuffle":"match"} onChange={e=>setShuffled(e.target.value==="shuffle")}><option value="match">同语种</option><option value="shuffle">打乱</option></select></label><div className="field">接力棒数<div className="row counts" style={{"--choice":(length-4)/2} as React.CSSProperties}><i className="count-slider" aria-hidden="true"/>{[4,6,8].map(n=><label key={n}><input type="radio" name="relay-length" checked={n===length} onChange={()=>count(n)}/><span>{n}</span></label>)}</div></div><div className="history-nav"><button onClick={library}>历史</button><button className="primary" onClick={start}>开始</button><button onClick={()=>go("home")}>返回</button></div></>}
 {screen==="library"&&<>{heading("历史")}<div className="archive-list">{records.length===0&&<p>尚无完成的对局</p>}{records.map(r=><div className="history-entry" key={r.id}><button onClick={async()=>{try{replay(await api.open(r.id));select(0);go("replay")}catch(e){fail(e)}}}><span className="history-title">{r.title}</span><span className="history-count">{r.length} 棒</span><time dateTime={r.date}>{new Date(r.date).toLocaleDateString()}</time></button><button onClick={()=>setDeleting(r.id)}>删除</button></div>)}</div><button onClick={()=>go("lobby")}>返回</button></>}
 {screen==="turn"&&view&&<><Rail count={view.length} at={view.address.step}/>{view.human?<div className="human-turn" key={view.address.step}><h2>{view.role==="generate"?"生成":"识别"}</h2>{view.role==="generate"?<><p>{view.source}</p><Recorder disabled={menu||busy} volume={prefs.volume} submit={recording=>next({recording})}/></>:<>{view.recording&&<AudioFile id={view.address.game} file={view.recording} volume={prefs.volume}/>}<textarea aria-label="听写稿" value={draft} onChange={e=>write(e.target.value)}/><button disabled={!draft.trim()||busy} onClick={()=>next({transcript:draft})}>提交听写</button></>}</div>:view.status!=="error"&&<Waiting step={view.address.step} recognizing={view.role==="recognize"}/>}{view.error&&<p role="alert">{view.error} {!view.human&&<button onClick={()=>next()}>重试</button>}</p>}</>}
 {screen==="replay"&&archive&&move&&<>{heading("整局回放")}<Rail count={archive.moves.length} at={at} log={archive} select={select}/><dl className="comparison"><dt>原题</dt><dd>{archive.prompt.text}</dd><dt>最终</dt><dd>{mandarinResult(archive.prompt,archive.moves.at(-1)?.text??"")}</dd></dl><div className="replay-track" key={move.step}>
   <div className="track-tags" role="group" aria-label="本棒信息">
     <span className="tag-dialect">{move.seat.dialect}</span><span className="tag-role">{move.audio?"生成":"识别"}</span><span className="tag-player">{move.seat.human?"真人":"AI"}</span>
   </div>
   <div className="replay-output">
     {move.audio?<AudioFile id={archive.id} file={move.audio} volume={prefs.volume}/>:<div className="transcript-slot">
       {prefs.subtitles?<p id="detail">{move.text}</p>:<details><summary>展开听写稿</summary><p id="detail">{move.text}</p></details>}
     </div>}
   </div>
 </div><Reactions volume={prefs.effects}/><button onClick={()=>home("lobby")}>再玩一局</button></>}
 </section>{deleting&&<PauseMenu label="删除历史" onResume={()=>setDeleting("")}><h3 className="delete-title">删除这条历史？</h3><div className="delete-actions"><button autoFocus onClick={()=>setDeleting("")}>取消</button><button onClick={async()=>{try{listing(await api.deleteArchive(deleting));setDeleting("")}catch(e){setDeleting("");fail(e)}}}>确认</button></div></PauseMenu>}{sub&&<section id="settings" className="active">{settingsPage}</section>}{menu&&!sub&&<PauseMenu onResume={resume}>{<><button onClick={resume}>继续游戏</button><button onClick={()=>subpage(true)}>设置</button><button onClick={()=>home("home")}>回到主界面</button><button onClick={()=>api.exit()}>退出游戏</button></>}</PauseMenu>}{error&&<p className="warn" role="alert">{error}</p>}</main>
}
createRoot(document.getElementById("root")!).render(<App/>);
