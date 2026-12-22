// Local models only. No cloud calls. Same-audio ASR pairs + independent relay chains.
import {readFileSync as read,writeFileSync as write,existsSync as exists,mkdirSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {LocalSpeech} from '../../src/local.ts';
import {prompts,judge} from '../../src/judge.ts';
import {transcriptDisplay} from '../../src/transcript.ts';
import {tasks,labels} from './plan.mjs';
const command=process.argv[2];
if(!['run','analyze'].includes(command))throw Error('Usage: ablation.mjs run|analyze [output-directory]');
const dir=resolve(process.argv[3]??'docs/evaluation/ablation');
mkdirSync(dir,{recursive:true});
const hash=b=>createHash('sha256').update(b).digest('hex');
const signal=new AbortController().signal;
const ttsBase=process.env.LOCAL_TTS_BASE_URL??'http://127.0.0.1:8011';
const asrBase=process.env.LOCAL_ASR_BASE_URL??'http://127.0.0.1:8012';
const providers=Object.fromEntries(['auto','known'].map(m=>[m,new LocalSpeech(ttsBase,asrBase,undefined,undefined,m)]));
const file=(name,ext='json')=>join(dir,name+'.'+ext);
const load=name=>JSON.parse(read(file(name),'utf8'));
const save=(name,x)=>write(file(name),JSON.stringify(x,null,2),{flag:'wx'});
const metadata={schema:1,experiment:'asr-language-ablation',languageModes:['auto','known'],
 schedule:tasks,prompts:prompts.map(p=>p.text),normalization:'NFKC+OpenCC+lowercase; strip punctuation/space'};
if(exists(file('manifest')))assert.deepEqual(load('manifest'),metadata);
else if(command==='run')save('manifest',metadata);
else throw Error('No manifest found');
async function audio(name,source,d){
 const wav=file(name,'wav'),meta=name+'-audio';
 if(exists(wav)&&exists(file(meta))){
  const info=load(meta),b=read(wav);assert.equal(info.source,source);assert.equal(info.dialect,d);assert.equal(hash(b),info.hash);
  return {bytes:b,...info};
 }
 const start=performance.now(),p=providers.auto;
 const bytes=await p.download(await p.synthesize(source,labels[d],signal),signal);
 const info={source,dialect:d,hash:hash(bytes),tts:Math.round(performance.now()-start)};
 write(wav,bytes);if(exists(file(meta)))throw Error('Incomplete audio checkpoint '+name);
 save(meta,info);return {bytes,...info};
}
async function recognize(name,a,mode,extra){
 if(exists(file(name))){
  const row=load(name);assert.equal(row.hash,a.hash);assert.equal(row.languageMode,mode);assert.equal(row.source,a.source);return row;
 }
 const start=performance.now(),text=await providers[mode].recognize(a.bytes,signal,labels[a.dialect]);
 const row={...extra,languageMode:mode,source:a.source,text,hash:a.hash,tts:a.tts,asr:Math.round(performance.now()-start)};
 save(name,row);console.log(name,text);return row;
}
if(command==='run'){
 for(const base of new Set([ttsBase,asrBase])){
  const h=await (await fetch(base+'/health',{signal:AbortSignal.timeout(6000)})).json();
  assert(h.configured,'Service not configured '+base);
  if(base===asrBase)assert(h.language_modes?.includes('known'),'Update and restart ASR service first');
 }
 // Alternate order to reduce systematic ordering bias.
 for(const [i,x] of tasks.filter(x=>x.t===1).entries()){
  const name='paired-'+x.p+x.start,a=await audio(name,prompts[x.p].text,x.d);
  for(const mode of i%2?['known','auto']:['auto','known'])
   await recognize(name+'-'+mode,a,mode,{experiment:'paired',...x});
 }
 // The original transcripts seed separate auto/known chains. Subsequent texts may diverge.
 for(const mode of ['auto','known']){
  for(const x of tasks.filter(x=>x.chain)){
   const name='relay-'+mode+'-'+x.p+'-'+x.t;
   if(x.t===1){
    if(!exists(file(name)))save(name,{...load('paired-'+x.p+x.start+'-'+mode),experiment:'relay'});
   }else{
    const previous=load('relay-'+mode+'-'+x.p+'-'+(x.t-1));
    const a=await audio(name,previous.text,x.d);
    await recognize(name,a,mode,{experiment:'relay',...x});
   }
  }
 }
}
const rows=readdirSync(dir).filter(n=>/^(paired-\d+[MCS]-(auto|known)|relay-(auto|known)-\d+-\d+)\.json$/.test(n)).map(n=>load(n.slice(0,-5)));
assert.equal(rows.length,84,'Incomplete run. Resume with run.');
const clean=x=>transcriptDisplay(x.normalize('NFKC')).toLowerCase().replace(/[\p{P}\s]/gu,'');
function ed(a,b){
 a=Array.from(a);b=Array.from(b);let v=Array.from({length:b.length+1},(_,i)=>i);
 for(const c of a){const u=[v[0]+1];for(let j=0;j<b.length;j++)u.push(Math.min(u[j]+1,v[j+1]+1,v[j]+Number(c!==b[j])));v=u}
 return v[b.length];
}
for(const row of rows){
 const ref=clean(prompts[row.p].text),prev=clean(row.source),out=clean(row.text);
 Object.assign(row,{cum:ed(ref,out),step:ed(prev,out),n:Array.from(ref).length,m:Array.from(prev).length});
 const {retained,total}=judge(prompts[row.p],[row.text])[0];
 Object.assign(row,{retained,total});
}
const groups={};
function summarize(label,a){
 assert(a.length);const sum=k=>a.reduce((s,x)=>s+x[k],0);
 groups[label]={count:a.length,cer:100*sum('cum')/sum('n'),stepCER:100*sum('step')/sum('m'),
 kirr:100*sum('retained')/sum('total'),exact:a.filter(x=>!x.cum).length,asrSeconds:sum('asr')/a.length/1000};
}
for(const mode of ['auto','known']){
 const pairs=rows.filter(r=>r.experiment==='paired'&&r.languageMode===mode);
 assert.equal(pairs.length,18);summarize('paired '+mode,pairs);
 for(const d of Object.keys(labels))summarize('paired '+mode+' '+d,pairs.filter(r=>r.d===d));
 for(let t=1;t<=4;t++)summarize('relay '+mode+' R'+t,rows.filter(r=>r.experiment==='relay'&&r.languageMode===mode&&r.t===t));
}
for(const x of tasks.filter(x=>x.t===1)){
 const a=load('paired-'+x.p+x.start+'-auto'),b=load('paired-'+x.p+x.start+'-known');
 assert.equal(a.hash,b.hash);assert.equal(a.source,b.source);
}
write(join(dir,'summary.json'),JSON.stringify({groups,rows},null,2)+'\n');
console.table(groups);

