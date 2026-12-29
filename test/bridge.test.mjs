import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes,randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bridge, match, digest, valid } from '../lib/core.mjs';
import { request } from '../lib/client.mjs';
import { call,listen,endpoint } from '../lib/pipe.mjs';
import { paths,bind,binding,find,adapter } from '../lib/windows.mjs';
import { demo } from '../lib/demo.mjs';

const question='标题 "A" | & $x\n下一行';
const user=s=>JSON.stringify({type:'USER_INPUT',content:'<USER_REQUEST>\n'+s+'\n</USER_REQUEST>'})+'\n';
const reply=s=>JSON.stringify({type:'PLANNER_RESPONSE',status:'DONE',content:s})+'\n';
const ask={op:'ask',text:question,send:true};
const delay=()=>new Promise(r=>setImmediate(r));
function fake() {
  const x={count:0,offset:0,log:'',busy:false,bad:false};
  x.io={snapshot:()=>({busy:x.busy,steps:0,offset:x.offset}),
    reserve:j=>{x.job=j;}, pending:()=>x.job, clear:()=>{x.job=null;},
    send:async text=>{x.count++;x.log=user(text)+reply('好');}, delta:()=>x.log,
    failed:()=>{x.bad=true;},isFailed:()=>x.bad};
  x.rpc=bridge(x.io,{sleep:delay,settle:0});
  return x;
}

test('offline demonstration',async()=>assert.equal((await demo()).status,'ok'));
test('resume distinguishes an empty queue from an unavailable or malformed status',async()=>{
  for (const state of [{status:'check_manually'},null,{status:'online'},{status:'online',pending:'invalid'}]) {
    const result=await request(async q=>{assert.equal(q.op,'status');return state;},['resume']);
    assert.equal(result.status,'check_manually');
  }
  assert.equal((await request(async()=>({status:'online',pending:null}),['resume'])).status,'no_pending');
});
test('strict text validation, no accidental send',async()=>{
  for (const s of ['','--help','x'.repeat(12001),'x\0','<USER_REQUEST>']) assert.equal(valid(s),false);
  const x=fake();
  assert.equal((await request(x.rpc,['ask'],()=>question)).status,'usage');
  assert.equal((await x.rpc({...ask,send:false})).status,'invalid_request');
  assert.equal(x.count,0);
});
test('partial log, unrelated prompt, competing turn and unfinished output',()=>{
  const hash=digest(question),data=user(question)+reply('好');
  assert.equal(match(data,hash).reply,'好');
  assert.equal(match(data+'{',hash).status,'waiting');
  assert.equal(match(data+user(question),hash).status,'interleaved');
  assert.equal(match(data,digest('other')).status,'interleaved');
  assert.equal(match(reply('unrelated'),hash).status,'waiting');
  assert.equal(match(data+'{"type":"RUNNING"}',hash).status,'waiting');
});
test('busy, disconnected and changed targets do not send',async()=>{
  const x=fake();x.busy=true;
  assert.equal((await x.rpc(ask)).status,'busy');
  x.busy=false;
  assert.equal((await x.rpc(ask,()=>false)).status,'changed');
  const p=x.rpc(ask); x.offset++;
  assert.equal((await p).status,'changed');
  assert.equal(x.count,0);
});
test('single flight, timeout, restart and resume without resending',async()=>{
  const x=fake();
  const p=request(x.rpc,['ask','--send'],()=>question,()=>{}, {timeout:0});
  assert.equal((await x.rpc(ask)).status,'busy');
  assert.equal((await p).status,'timeout');
  await delay();
  const restart=bridge(x.io,{sleep:delay,settle:0});
  assert.equal((await restart(ask)).status,'busy');
  assert.equal((await restart({op:'forget',key:randomUUID()})).status,'wrong_key');
  let got;
  await request(restart,['resume'],null,v=>{got=v.reply;},{delay});
  assert.equal(got,'好');assert.equal(x.count,1);assert.equal(x.job,null);
});
test('failed delivery keeps pending marker',async()=>{
  const x=fake();x.io.send=async()=>{throw Error()};
  const {key}=await x.rpc(ask);await delay();
  assert.equal((await x.rpc({op:'poll',key})).status,'delivery_uncertain');
  assert.equal((await x.rpc(ask)).status,'busy');
  assert.equal((await x.rpc({op:'forget',key})).status,'cleared');
});
test('local IPC rejects wrong key and delivers exactly one Unicode turn',async t=>{
  const x=fake(),key=randomBytes(32).toString('hex');
  const address=process.platform==='win32'?endpoint(key):path.join(os.tmpdir(),randomUUID()+'.sock');
  const server=listen(address,key,x.rpc);
  t.after(()=>server.close());
  await once(server,'listening');
  await assert.rejects(call(address,'00'.repeat(32),ask));
  assert.equal(x.count,0);
  let out;
  await request(q=>call(address,key,q),['ask','--send'],()=>question,r=>{out=r;},{delay});
  assert.equal(out.reply,'好');assert.equal(x.count,1);assert.equal(x.job,null);
});
test('synthetic index, duplicate titles, exact pin, manifest isolation, byte offset',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ab-test-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const p=paths(path.join(temp,'user'),path.join(temp,'local'));
  const id=randomUUID(),title='Example review';
  const logs=path.join(p.base,'brain',id,'.system_generated','logs');
  fs.mkdirSync(logs,{recursive:true});
  fs.mkdirSync(path.dirname(p.exe),{recursive:true});fs.writeFileSync(p.exe,'');
  const f=path.join(logs,'transcript.jsonl');fs.writeFileSync(f,'旧记录\n');
  const db=new DatabaseSync(path.join(p.base,'conversation_summaries.db'));
  db.exec('create table conversation_summaries(conversation_id,title,project_id,parent_conversation_id,step_count,not_fully_idle)');
  for (const i of [id,randomUUID()]) db.prepare('insert into conversation_summaries values(?,?,?,?,?,?)').run(i,title,'sample','',1,0);
  db.close();
  assert.equal(find(p,title).length,2);
  assert.equal(bind(p,id,'wrong','example').status,'target_mismatch');
  assert.equal(bind(p,id,title,'example').status,'bound');
  assert.equal(bind(p,id,title,'example').status,'invalid_or_exists');
  const b=binding(p),a=adapter(p,b);
  assert.equal(b.id,id);
  assert.ok(!fs.readFileSync(p.manifest,'utf8').includes(b.channel));
  assert.equal(fs.existsSync(path.join(temp,'user','.gemini','config','config.json')),false);
  const start=a.snapshot().offset;
  fs.appendFileSync(f,user(question));
  assert.equal(a.delta(start,a.snapshot().offset),user(question));
  assert.throws(()=>a.delta(start,0));
  assert.throws(()=>adapter(p,{...b,project:'different'}).snapshot());
  const job={key:randomUUID(),offset:start,hash:digest(question)};
  a.reserve(job);assert.throws(()=>a.reserve(job));assert.deepEqual(a.pending(),job);
  a.clear(job.key);assert.equal(a.pending(),null);
});
