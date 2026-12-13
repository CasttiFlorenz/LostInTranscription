import React,{useState,useEffect,useRef} from "react";
import {createRoot} from "react-dom/client";
import {Player,Recorder,urlFor} from "./media";
import {transcriptDisplay} from "./transcript";
import {dialects} from "./lineup";
import {localDialects} from "./provider";
import type {Dialect,HumanPosition} from "./lineup";
import type {Host,Archive,Submission,Feedback} from "./host";
import {backendFields} from "./options";
import type {BackendOptions} from "./options";
import {useMusic,buttonSound} from "./sound";
type View=ReturnType<Host["view"]>;
type Settings={cloud:BackendOptions;volume:number;effects:number;music:number;subtitles:boolean;pool:Dialect[];backend:string};
type RecordInfo={id:string;date:string;title:string;length:number;flowers?:number;eggs?:number};
declare global {interface Window {game:{
 settings():Promise<{settings:Settings;demo:boolean;configured:boolean}>;saveSettings(s:Settings&{key?:string}):Promise<Settings>;
 start(o:{length:number;mixed:boolean;shuffled:boolean;humanPosition?:HumanPosition;promptText?:string}):Promise<View>;advance(o:{address:View["address"];submission:Submission}):Promise<View>;
 pause():Promise<View>;resume():Promise<View>;cancel():Promise<void>;exit():Promise<void>;
 feedback(o:{id:string;step:number;value?:Feedback}):Promise<Archive>;deleteArchive(id:string):Promise<RecordInfo[]>;list():Promise<RecordInfo[]>;open(id:string):Promise<Archive>;audio(o:{id:string;file:string}):Promise<Uint8Array>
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
const icons={
 play:"M7 4L20 12 7 20Z",
 sliders:"M3 6h5m4 0h9M3 18h10m4 0h4M8 3h4v6H8zM13 15h4v6h-4z",
 radio:"M3 10q0-2 2-2h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2zM5 8l13-6M15 12h3m-3 4h3M11 14.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
 history:"M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2",
 mic:"M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10a7 7 0 0 0 14 0M12 17v5M9 22h6",
 listen:"M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v7H5q-2 0-2-2zM21 14h-4v7h2q2 0 2-2z"
};
function Icon({name}:{name:keyof typeof icons}){
 return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true" fill={name==="play"?"currentColor":"none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>
}
function Studio(){
 return <div className="studio" aria-hidden="true">{Array.from({length:32},(_,i)=><i key={i} style={{left:50+(i*37+3)%49+"%",top:(i*17+5)%49+"%",animationDelay:-i*.74+"s"}}/>)}</div>
}
function Timer(){
 const [elapsed,tick]=useState(0);
 useEffect(()=>{const start=performance.now();const id=setInterval(()=>tick(Math.floor((performance.now()-start)/1000)),1000);return()=>clearInterval(id)},[]);
 return <span className="timer" aria-live="off">{elapsed<12?"信号传送中":"仍在处理中，请稍候"} · {elapsed} 秒</span>
}
function Waiting({recognizing,step}:{recognizing:boolean;step:number}){
 return <div className="signal-stage" data-receiving={recognizing} role="status">
   <div className="monitor" aria-hidden="true"><Icon name={recognizing?"listen":"mic"}/></div>
   <div className="equalizer" aria-hidden="true">{Array.from({length:23},(_,i)=>
     <i key={i} style={{animationDelay:(i%7)*-.17+"s",height:12+36*Math.abs(Math.sin(i*.58))+"px"}}/>
   )}<span key={step} className="relay-glint" aria-hidden="true"/><span aria-hidden="true" className={recognizing?"scan-carriage":"transmit-pulse"}/></div>
   <h2 className="waiting">{recognizing?"正在识别语音":"正在合成语音"}</h2><Timer key={step}/>
 </div>
}
function Rail({count,at,log,select}:{count:number;at:number;log?:Archive;select?:(i:number)=>void}){
 return <div className="topline"><div id="rail" style={{"--seats":count,"--stop":at} as React.CSSProperties}><span className="handoff" aria-hidden="true"><i/></span><ol className="rail">{Array.from({length:count},(_,i)=>{
 const label=<><b>{i+1}{i===at&&<i className="node-flare" aria-hidden="true"/>}</b><em>{i%2?"识别":"生成"}</em>{log&&<><small>{log.seats[i].dialect}</small>{log.moves[i]?.feedback&&<span className={"feedback-marker "+log.moves[i].feedback} aria-label={log.moves[i].feedback==="flower"?"本棒已献花":"本棒已扔鸡蛋"}/>}</>}</>;
 return <li key={i} aria-current={i===at?"step":undefined} className={i===at?"now":i<at?"done":""}>{select?<button className="node" onClick={()=>select(i)}>{label}</button>:label}</li>})}</ol></div><span id="phase">{at+1} / {count}</span></div>
}
function PauseMenu({children,onResume,label="游戏菜单"}:{children:React.ReactNode;onResume:()=>void;label?:string}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close()},[]);
 return <dialog ref={dialog} className="panel-menu" aria-label={label} onCancel={e=>{e.preventDefault();onResume()}}>{children}</dialog>
}
function FeedbackButtons({value,onChange}:{value?:Feedback;onChange:(v?:Feedback)=>Promise<void>}){
 const [saving,setSaving]=useState(false);
 async function choose(next:Feedback){setSaving(true);try{await onChange(value===next?undefined:next)}finally{setSaving(false)}}
 return <div className="feedback"><p>{value?"已记录本棒反馈，可再次点击取消":"为这一棒留个反馈"}</p><div className="feedback-choices">
 {(["flower","egg"] as const).map(kind=><button key={kind} className={"feedback-choice "+kind} aria-pressed={value===kind} disabled={saving} onClick={()=>void choose(kind)}>
 <svg aria-hidden="true" viewBox="0 0 40 48">{kind==="flower"?<><path d="M20 25v19m0-6c-9 0-12-5-12-8 8 0 12 3 12 8m0-4c8 0 11-5 11-8-7 0-11 3-11 8"/>{[0,72,144,216,288].map(r=><ellipse key={r} cx="20" cy="13" rx="5" ry="8" transform={"rotate("+r+" 20 19)"}/>)}<circle cx="20" cy="19" r="4"/></>:<><path d="M20 4C12 4 7 21 7 29a13 13 0 0 0 26 0C33 21 28 4 20 4Z"/><path className="egg-mark" d="m13 24 6-3 4 5 5-4"/></>}</svg>
 <span><strong>{kind==="flower"?"献花":"扔鸡蛋"}</strong><small>{kind==="flower"?"这棒很棒":"这棒听岔了"}</small></span></button>)}
 </div></div>
}
function Choice({title,labels,second,change}:{title:string;labels:[string,string];second:boolean;change:(value:boolean)=>void}){
 return <div className="field">{title}<div className="choice" role="group" aria-label={title}>
  {labels.map((name,i)=><button key={name} aria-pressed={second===Boolean(i)} onClick={()=>change(Boolean(i))}>{name}</button>)}
 </div></div>
}
function App(){
 const historyFrom=useRef("lobby");
 const [screen,page]=useState("home"),[prefs,configure]=useState<Settings|null>(null),[demo,setDemo]=useState(false),[configured,setConfigured]=useState(false);
 const [error,report]=useState(""),[length,count]=useState(6),[mixed,mode]=useState(true),[menu,overlay]=useState(false),[sub,subpage]=useState(false);
 const [view,update]=useState<View|null>(null),[archive,replay]=useState<Archive|null>(null),[at,select]=useState(0),[records,listing]=useState<RecordInfo[]>([]),[draft,write]=useState("");
 const [replaceKey,setReplaceKey]=useState(false);
 const keyInput=useRef<HTMLInputElement>(null);
 const [shuffled,setShuffled]=useState(false);
 const [humanPosition,setHumanPosition]=useState<HumanPosition>("random"),[topicMode,setTopicMode]=useState("system"),[topic,setTopic]=useState("");
 const [originalText,setOriginalText]=useState(false);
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
 async function start(){try{const v=await api.start({length,mixed,shuffled,humanPosition:mixed?(topicMode==="custom"?"first":humanPosition):undefined,promptText:mixed&&topicMode==="custom"?topic:undefined});invalidate();write("");update(v);setOriginalText(false);go("turn")}catch(e){fail(e)}}
 async function toggleMenu(){invalidate();document.querySelectorAll("audio").forEach(a=>a.pause());overlay(true);if(screen==="turn")update(await api.pause())}
 async function resume(){if(screen==="turn")update(await api.resume());overlay(false);subpage(false)}
 async function home(s:string){invalidate();await api.cancel();update(null);replay(null);overlay(false);subpage(false);go(s)}
 async function save(){if(!prefs)return;try{const key=keyInput.current?.value.trim();configure(await api.saveSettings({...prefs,pool:prefs.pool.filter(d=>availableDialects.includes(d)),key}));if(key){setConfigured(true);if(keyInput.current)keyInput.current.value=""}if(sub){subpage(false);report("")}else go("home")}catch(e){fail(e)}}
 async function library(){try{listing(await api.list());historyFrom.current=screen;go("library")}catch(e){fail(e)}}
 if(!prefs)return <main>{error||"载入中"}</main>;
 const availableDialects=prefs.backend==="local"?localDialects:prefs.cloud.BAILIAN_TTS_MODEL==="qwen-audio-3.1-tts-flash"?dialects:dialects.slice(0,3);
 const change=(p:Partial<Settings>)=>configure({...prefs,...p});
 const heading=(s:string)=><div className="page-title"><h2>{s}</h2></div>;
 async function discard(){
  try{
   configure((await api.settings()).settings);
   if(sub){subpage(false);report("")}else go("home")
  }catch(e){fail(e)}
 }
 const actions=(label:string)=><div className="actions"><button onClick={discard}>返回</button><button className="primary" onClick={save}>{label}</button></div>;
 const settings=<>{(["volume","effects","music"] as const).map((k,i)=><label key={k} className="field">{["语音播放音量","按钮点击音量","背景音乐音量"][i]} <input type="range" min="0" max="100" value={prefs[k]} onChange={e=>change({[k]:+e.target.value})}/>{prefs[k]}</label>)}<label className="field">回放显示识别字幕<input type="checkbox" checked={prefs.subtitles} onChange={e=>change({subtitles:e.target.checked})}/></label>{actions("保存设置")}</>;
 const settingsPage=<div className="grid"><div className="side">{heading("游戏设置")}</div><div className="paper">{settings}</div></div>;
 const move=archive?.moves[at];
 return <main onClick={e=>{if((e.target as HTMLElement).closest("button"))buttonSound(prefs.effects)}}>
 {!sub&&(screen==="turn"||screen==="replay")&&<button className="gear" aria-label="游戏菜单" onClick={toggleMenu}><span aria-hidden="true">Ⅱ</span></button>}
 <Studio/><section hidden={sub} key={screen} id={screen} className={"active "+(["home","settings","config"].includes(screen)?"":"stage")}>
 {screen==="home"&&<div className="title-menu">
   <h1>Lost in Transcription</h1>
   <nav aria-label="主菜单">
    <button className="primary" onClick={()=>go("lobby")}><Icon name="play"/>开始游戏</button>
    <button onClick={()=>go("config")}><Icon name="radio"/>AI 玩家配置</button>
    <button onClick={library}><Icon name="history"/>历史</button>
    <button onClick={()=>go("settings")}><Icon name="sliders"/>设置</button>
   </nav>
   <div className="station"><i/>{demo?"离线演示":prefs.backend==="local"?"本地模型":"百炼 API"}</div>
 </div>}
 {screen==="settings"&&settingsPage}
 {screen==="config"&&<div className="grid"><div className="side">{heading("AI 玩家配置")}</div><div className="paper console"><label>运行方式 <select value={prefs.backend} onChange={e=>change({backend:e.target.value,pool:e.target.value==="local"?[...localDialects]:prefs.pool})}><option value="cloud">百炼 API</option><option value="local">本地小模型</option></select></label>{prefs.backend==="local"?<p>本地语音：M5-TTS CustomVoice + Qwen3-ASR 0.6B。支持普通话、粤语和川渝话。请先启动 WSL 两个语音服务；每次推理需要等待模型加载。</p>:<label>百炼 API Key{configured&&!replaceKey&&!demo?<span className="saved-key"><span aria-label="当前密钥">••••••••</span><button type="button" onClick={()=>setReplaceKey(true)}>更换</button></span>:<input ref={keyInput} type="password" disabled={demo} autoComplete="off" placeholder={demo?"离线演示":configured?"已配置，留空保留":"输入或粘贴密钥"}/>}</label>}{prefs.backend==="cloud"&&<details className="routing"><summary>模型、音色与接入地址</summary><button type="button" onClick={()=>change({cloud:{...prefs.cloud,BAILIAN_TTS_MODEL:"qwen-audio-3.1-tts-flash",BAILIAN_VOICE_ZH:"longanhuan_v3.1",BAILIAN_VOICE_YUE:"longanhuan_v3.1",BAILIAN_VOICE_CHUAN:"longanhuan_v3.1"}})}>使用 3.1 Flash 方言预设</button><div className="routing-grid">{(Object.keys(backendFields) as (keyof BackendOptions)[]).map(k=><label key={k}>{backendFields[k]}<input value={prefs.cloud[k]} placeholder={k.includes("VOICE")?"填写兼容音色 ID":""} onChange={e=>change({cloud:{...prefs.cloud,[k]:e.target.value.trim()}})}/></label>)}</div></details>}<h3>参与语种</h3><p className="hint">只勾选普通话，即可进行普通话接力。</p><div className="row">{availableDialects.map(d=><label key={d}><input type="checkbox" checked={prefs.pool.includes(d)} onChange={e=>change({pool:e.target.checked?[...prefs.pool,d]:prefs.pool.filter(x=>x!==d)})}/>{d}</label>)}</div>{actions("保存配置")}</div></div>}
 {screen==="lobby"&&<>{heading("开局准备")}<Choice title="游戏模式" labels={["人机混合","全 AI"]} second={!mixed} change={v=>mode(!v)}/>
 <Choice title="识别语言" labels={["同语种","打乱"]} second={shuffled} change={setShuffled}/>{mixed&&<><label className="field">题目来源<select aria-label="题目来源" value={topicMode} onChange={e=>setTopicMode(e.target.value)}><option value="system">系统随机抽题</option><option value="custom">我来出题并开棒</option></select></label>{topicMode==="custom"?<div className="topic-entry"><label>我的题目<textarea aria-label="我的题目" value={topic} onChange={e=>setTopic(e.target.value)} placeholder="写一句想让大家接力的话"/></label><p className="hint">{[...topic].length} / 120 字 · 你将完成第 1 棒朗读</p></div>:<label className="field">我的接棒位置<select aria-label="我的接棒位置" value={humanPosition} onChange={e=>setHumanPosition(e.target.value as HumanPosition)}><option value="random">随机接一棒</option><option value="first">第 1 棒 · 朗读</option><option value="listen">第 2 棒 · 听写</option><option value="later">后续随机接棒</option></select></label>}</>}<div className="field">接力棒数<div className="row counts" style={{"--choice":(length-4)/2} as React.CSSProperties}><i className="count-slider" aria-hidden="true"/>{[4,6,8].map(n=><label key={n}><input type="radio" name="relay-length" checked={n===length} onChange={()=>count(n)}/><span>{n}</span></label>)}</div></div><div className="history-nav"><button onClick={library}>历史</button><button className="primary" disabled={mixed&&topicMode==="custom"&&(!topic.trim()||[...topic].length>120)} onClick={start}>开始</button><button onClick={()=>go("home")}>返回</button></div></>}
 {screen==="library"&&<>{heading("历史")}<div className="archive-list">{records.length===0&&<p>尚无完成的对局</p>}{records.map(r=><div className="history-entry" key={r.id}><button onClick={async()=>{try{replay(await api.open(r.id));select(0);go("replay")}catch(e){fail(e)}}}><span className="history-title">{r.title}</span><span className="history-count">{r.length} 棒{((r.flowers??0)+(r.eggs??0)>0)&&<small className="feedback-summary">献花 {r.flowers??0} · 鸡蛋 {r.eggs??0}</small>}</span><time dateTime={r.date}>{new Date(r.date).toLocaleDateString()}</time></button><button onClick={()=>setDeleting(r.id)}>删除</button></div>)}</div><button onClick={()=>go(historyFrom.current)}>返回</button></>}
 {screen==="turn"&&view&&<><Rail count={view.length} at={view.address.step}/><p className="turn-language"><Icon name={view.role==="recognize"?"listen":"mic"}/>第 {view.address.step+1} 棒　{view.role==="recognize"?"待识别语音："+view.audioDialect:"本棒朗读："+view.dialect}</p>{view.human?<div className="human-turn" key={view.address.step}><h2>{view.role==="generate"?"朗读":"听写"}</h2>{view.role==="generate"?<><p>{view.source}</p>{prefs.backend==="local"&&<p>录音请控制在 0.2–40 秒。</p>}<Recorder disabled={menu||busy} volume={prefs.volume} submit={recording=>next({recording})}/></>:<>{view.recording&&<AudioFile id={view.address.game} file={view.recording} volume={prefs.volume}/>}<textarea placeholder="把你听到的话写在这里…" aria-label="听写稿" value={draft} onChange={e=>write(e.target.value)}/><button disabled={!draft.trim()||busy} onClick={()=>next({transcript:draft})}>提交听写</button></>}</div>:view.status!=="error"&&<Waiting step={view.address.step} recognizing={view.role==="recognize"}/>}{view.error&&<p role="alert">{view.error} {!view.human&&<button onClick={()=>next()}>重试</button>}</p>}</>}
 {screen==="replay"&&archive&&move&&<>{heading("整局回放")}<Rail count={archive.moves.length} at={at} log={archive} select={select}/><dl className="comparison"><dt>原题</dt><dd>{archive.prompt.text}</dd><dt>最终</dt><dd>{transcriptDisplay(archive.moves.at(-1)?.text??"",originalText)}</dd></dl><button className="transcript-switch" aria-pressed={originalText} onClick={()=>setOriginalText(!originalText)}>{originalText?"显示简体文字":"查看原始转写"}</button><div className="replay-track" key={move.step}>
   <div className="track-tags" role="group" aria-label="本棒信息">
     <span className="tag-dialect">{move.seat.dialect}</span><span className="tag-role">{move.audio?"生成":"识别"}</span><span className="tag-player">{move.seat.human?"真人":"AI"}</span>
   </div>
   <div className="replay-output">
     {move.audio?<AudioFile id={archive.id} file={move.audio} volume={prefs.volume}/>:<div className="transcript-slot">
       {prefs.subtitles?<p id="detail">{transcriptDisplay(move.text??"",originalText)}</p>:<details><summary>展开听写稿</summary><p id="detail">{transcriptDisplay(move.text??"",originalText)}</p></details>}
     </div>}
   </div>
 </div><FeedbackButtons value={move.feedback} onChange={async value=>{try{replay(await api.feedback({id:archive.id,step:move.step,value}))}catch(e){fail(e)}}}/><button onClick={()=>home("lobby")}>再玩一局</button></>}
 </section>{deleting&&<PauseMenu label="删除历史" onResume={()=>setDeleting("")}><h3 className="delete-title">删除这条历史？</h3><div className="delete-actions"><button autoFocus onClick={()=>setDeleting("")}>取消</button><button onClick={async()=>{try{listing(await api.deleteArchive(deleting));setDeleting("")}catch(e){setDeleting("");fail(e)}}}>确认</button></div></PauseMenu>}{sub&&<section id="settings" className="active">{settingsPage}</section>}{menu&&!sub&&<PauseMenu onResume={resume}>{<><h2>游戏暂停</h2><button className="primary" onClick={resume}>继续游戏</button><button onClick={()=>subpage(true)}>设置</button><button onClick={()=>home("home")}>回到主界面</button><button onClick={()=>api.exit()}>退出游戏</button></>}</PauseMenu>}{error&&<p className="warn" role="alert">{error}</p>}</main>
}
createRoot(document.getElementById("root")!).render(<App/>);
