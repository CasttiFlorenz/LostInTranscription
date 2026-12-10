import {useEffect} from "react";
let audio:AudioContext|undefined;
function context(){return audio??=new AudioContext()}
function note(ctx:AudioContext,hz:number,time:number,length:number,gain:number,type:OscillatorType="sine",endHz=hz){
 const o=ctx.createOscillator(),g=ctx.createGain();o.type=type;o.frequency.setValueAtTime(hz,time);o.frequency.exponentialRampToValueAtTime(endHz,time+length);
 g.gain.setValueAtTime(.00001,time);g.gain.exponentialRampToValueAtTime(Math.max(.00002,gain),time+.009);g.gain.exponentialRampToValueAtTime(.00001,time+length);
 o.connect(g);g.connect(ctx.destination);o.start(time);o.stop(time+length);o.onended=()=>{o.disconnect();g.disconnect()};
}
export function buttonSound(volume:number){
 if(!volume)return;
 const ctx=context();
 void ctx.resume();
 note(ctx,520,ctx.currentTime,.06,volume/5000);
}
export function reactionSound(flower:boolean,volume:number){
 if(!volume)return;const c=context();void c.resume();const t=c.currentTime,v=volume/100;
 if(flower){[659,830,988,1318].forEach((f,i)=>note(c,f,t+i*.075,.32,.1*v));return}
 note(c,580,t,.28,.055*v,"triangle",165);note(c,180,t+.29,.24,.29*v,"sine",42);
 const n=c.createBuffer(1,Math.ceil(c.sampleRate*.13),c.sampleRate),samples=n.getChannelData(0);
 for(let i=0;i<samples.length;i++)samples[i]=(Math.random()*2-1)*Math.exp(-8*i/samples.length)*.33*v;
 const crack=c.createBufferSource();crack.buffer=n;crack.connect(c.destination);crack.start(t+.29);crack.onended=()=>crack.disconnect();
}
export function useMusic(volume:number){
 useEffect(()=>{if(!volume)return;let step=0;
 const melody=[72,0,76,79,0,76,74,0,69,72,0,76,74,0,71,0,67,71,74,0,77,74,0,71,72,0,76,74,72,0,0,0];
 const tick=()=>{if(document.hidden||!audio||audio.state!=="running")return;const c=audio,t=c.currentTime,m=melody[step],gain=volume/100;
 if(m)note(c,440*2**((m-69)/12),t,.32,.095*gain,"triangle");
 if(step%4===0)note(c,[131,110,98,131][Math.floor(step/8)],t,.42,.1*gain);
 step=(step+1)%melody.length};
 const unlock=()=>{void context().resume()};window.addEventListener("pointerdown",unlock);window.addEventListener("keydown",unlock);
 const timer=setInterval(tick,255);return()=>{clearInterval(timer);window.removeEventListener("pointerdown",unlock);window.removeEventListener("keydown",unlock)}
 },[volume])
}
