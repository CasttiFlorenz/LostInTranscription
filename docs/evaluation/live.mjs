// Node 24. Each provider runs 18 matched single rounds and 18 continuation rounds.
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createHash} from 'node:crypto';
import {prompts} from '../../src/judge.ts';
import {Bailian} from '../../src/bailian.ts';
import {LocalSpeech} from '../../src/local.ts';
import {serviceBase} from '../../src/region.ts';
import {labels,tasks} from './plan.mjs';
const dir=new URL('./live/',import.meta.url);
mkdirSync(dir,{recursive:true});
async function run(mode){
 const cloud=mode==='cloud';
 const signal=new AbortController().signal;
 const provider=cloud?new Bailian({base:serviceBase(),key:process.env.DASHSCOPE_API_KEY||parseEnv(readFileSync(new URL('../../.env',import.meta.url),'utf8')).DASHSCOPE_API_KEY,
 ttsModel:'qwen-audio-3.1-tts-flash',asrModel:'qwen-audio-3.1-asr-flash',
 voices:Object.fromEntries(Object.values(labels).map(d=>[d,'longanhuan_v3.1']))}):new LocalSpeech();
 if(!cloud)for(const port of [8011,8012]){
  const res=await fetch('http://127.0.0.1:'+port+'/health',{signal:AbortSignal.timeout(6000)});
  if(!res.ok||!(await res.json()).configured)throw Error('Service unavailable '+port);
 }
 function charge(stage){
  if(!cloud)return;
  for(let i=1;i<=40;i++){
   try{writeFileSync(new URL(stage+i+'.attempt',dir),'1',{flag:'wx'});return}
   catch(e){if(e.code!=='EEXIST')throw e}
  }
  throw Error('Cloud request cap reached for '+stage);
 }
 for(const [index,{p,start,t,d}] of tasks.entries()){
  const file=n=>new URL(mode+'-'+p+start+'-'+n+'.json',dir);
  if(existsSync(file(t)))continue;
  const source=t===1?prompts[p].text:JSON.parse(readFileSync(file(t-1),'utf8')).text;
  const dialect=labels[d];
  console.log(mode,index+1,'/'+tasks.length,p,start,t,d);
  charge('tts');
  const begin=performance.now();
  const wav=await provider.download(await provider.synthesize(source,dialect,signal),signal);
  const mid=performance.now();
  charge('asr');
  const text=await provider.recognize(wav,signal,dialect);
  const end=performance.now();
  const row={mode,p,start,t,speaker:d,listener:d,source,text,tts:Math.round(mid-begin),asr:Math.round(end-mid),hash:createHash('sha256').update(wav).digest('hex')};
  writeFileSync(file(t),JSON.stringify(row),{flag:'wx'});
  console.log(mode,'completed',index+1,text);
 }
}
const modes=process.argv.slice(2);
if(!modes.length||modes.some(x=>!['cloud','local'].includes(x)))throw Error('Specify local and/or cloud');
await Promise.all([...new Set(modes)].map(m=>run(m).catch(e=>{console.error(m,e.cause?.code??e.message);process.exitCode=1})));
