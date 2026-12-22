// Offline by default. Recompute the archived scores without any model calls.
import {tasks,dialects} from './plan.mjs';
import {existsSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {prompts,judge} from '../../src/judge.ts';
import {transcriptDisplay} from '../../src/transcript.ts';
const url=f=>new URL(f,import.meta.url);
const clean=x=>transcriptDisplay(x.normalize('NFKC')).toLowerCase().replace(/[\p{P}\s]/gu,'');
const num=x=>x.replace(/\b180\b/g,'一百八').replace(/\b800\b/g,'八百');
// Independent reference implementation for checking scores across game versions.
function ed(a,b){
 a=Array.from(a); b=Array.from(b);
 const v=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  let diag=v[0];v[0]=i;
  for(let j=1;j<=b.length;j++){
   const old=v[j];v[j]=Math.min(v[j-1]+1,old+1,diag+Number(a[i-1]!==b[j-1]));diag=old;
  }
 }
 return v[b.length];
}
assert.equal(ed('kitten','sitting'),3);
assert.equal(num('酒181杯'),'酒181杯');
assert.equal(num('酒180一杯'),'酒一百八一杯');
const rows=[],groups={};
const live=process.argv.includes('--live');
const archived=live?null:JSON.parse(readFileSync(url('benchmark.json'),'utf8'));
const modes=['local','cloud'];
const expected=modes.length*tasks.length;
const key=x=>x.mode+'-'+x.p+x.start+'-'+x.t;
const index=new Map(archived?.rows.map(x=>[key(x),x]));
if(live) assert.equal(readdirSync(url('live/')).filter(f=>f.endsWith('.json')).length,expected);
else assert.equal(index.size,expected);
for(const mode of modes){
 const last=new Map();
 for(const {p,start,t,d,chain} of tasks){
  const prompt=prompts[p], ref=clean(prompt.text);
  const previous=t===1?prompt.text:last.get(p);
  const id=key({mode,p,start,t});
  const x=live?JSON.parse(readFileSync(url('live/'+id+'.json'),'utf8')):index.get(id);
  assert(x,'Missing record '+id);
  assert.deepEqual([x.mode,x.p,x.start,x.t,x.speaker,x.listener,x.source],[mode,p,start,t,d,d,previous]);
  const {source,text,tts,asr,hash}=x;
  assert(tts>0&&asr>0&&text.trim()&&/^[a-f0-9]{64}$/.test(hash));
  const out=clean(text),prev=clean(previous);
  const [{retained,total}]=judge(prompt,[text]);
  const row={mode,p,start,t,speaker:d,listener:d,source,text,tts,asr,hash,
    chain,ref,prev,out,step:ed(prev,out),cum:ed(ref,out),adjusted:ed(num(ref),num(out)),
    n:Array.from(ref).length,m:Array.from(prev).length,retained,total,ms:tts+asr};
  if(!live) assert.deepEqual(row,x,id);
  rows.push(row);
  if(chain) last.set(p,text);
 }
 const a=rows.filter(x=>x.mode===mode);
 function add(label,b){
  const sum=k=>b.reduce((s,x)=>s+x[k],0);
  const rate=(k,n)=>sum(k)+'/'+sum(n)+' '+(100*sum(k)/sum(n)).toFixed(2)+'%';
  const sec=k=>+(sum(k)/b.length/1000).toFixed(4);
  const times=b.map(x=>x.ms).sort((x,y)=>x-y);
  groups[mode+' '+label]={count:b.length,step:rate('step','m'),cum:rate('cum','n'),adjusted:rate('adjusted','n'),
   keys:rate('retained','total'),exact:b.filter(x=>!x.cum).length,unchanged:b.filter(x=>!x.step).length,
   tts:sec('tts'),asr:sec('asr'),mean:sec('ms'),median:(times[Math.floor((b.length-1)/2)]+times[Math.floor(b.length/2)])/2000,
   min:times[0]/1000,max:times.at(-1)/1000};
 }
 add('all',a);add('first',a.filter(x=>x.t===1));
 for(const d of dialects)add(d,a.filter(x=>x.t===1&&x.speaker===d));
 for(let t=1;t<=4;t++)add('R'+t,a.filter(x=>x.chain&&x.t===t));
 add('chains',a.filter(x=>x.chain));
}
const probes={};
for(const prompt of prompts){
 const s=clean(prompt.text);
 function test(key,out){
  const [{retained,total}]=judge(prompt,[out]);
  const r=probes[key]??={cases:0,full:0};
  r.cases++;r.full+=Number(retained===total);
 }
 test('control',s);
 for(let i=0;i<s.length;i++){
  test('deletion',s.slice(0,i)+s.slice(i+1));
  test('duplication',s.slice(0,i+1)+s.slice(i));
  if(i+1<s.length&&s[i]!==s[i+1])test('swap',s.slice(0,i)+s[i+1]+s[i]+s.slice(i+2));
 }
}
if(live) writeFileSync(url('benchmark.local.json'),JSON.stringify({groups,probes,rows},null,2)+'\n');
else {
 assert.deepEqual(groups,archived.groups);
 assert.deepEqual(probes,archived.probes);
 console.log('Verified',rows.length,'rounds and all saved aggregates.');
}
console.table(groups);console.log(probes);

// Cross-check the complete relays with the history page when using main >= c9dbc1d.
if(existsSync(url('../../src/metrics.ts'))){
 const {measureRelay,summarize}=await import('../../src/metrics.ts');
 const history={};
 for(const mode of modes){
  const games=[];
  for(const first of rows.filter(r=>r.mode===mode&&r.chain&&r.t===1)){
   const moves=[];
   for(const row of rows.filter(r=>r.mode===mode&&r.chain&&r.p===first.p)){
    moves.push({source:row.source},{text:row.text});
   }
   games.push(measureRelay({mode,prompt:{text:first.source},moves}));
  }
  history[mode]=summarize(games);
 }
 console.log('History metrics for the six complete relays per provider');
 console.table(history);
}
