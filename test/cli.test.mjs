import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bridge } from '../lib/core.mjs';
import { endpoint,listen } from '../lib/pipe.mjs';

test('Windows CLI process communicates with synthetic Sidecar', {skip:process.platform!=='win32'}, async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ab-cli-'));
  const dir=path.join(tmp,'AgentBridge-Preview');
  fs.mkdirSync(dir);
  const channel=randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(dir,'binding.json'),JSON.stringify({id:'00000000-0000-4000-8000-000000000000',channel}));
  let job,log='',count=0;
  const rpc=bridge({
    pending:()=>job,reserve:j=>{job=j;},clear:()=>{job=null;},isFailed:()=>false,
    snapshot:()=>({busy:false,offset:0,steps:0}),delta:()=>log,
    send:async text=>{
      count++;
      log=[{type:'USER_INPUT',content:'<USER_REQUEST>'+text+'</USER_REQUEST>'},
        {type:'PLANNER_RESPONSE',status:'DONE',content:'模拟答复'}].map(x=>JSON.stringify(x)).join('\n');
    }
  },{settle:0});
  const server=listen(endpoint(channel),channel,rpc);
  t.after(()=>{server.close();fs.rmSync(tmp,{recursive:true,force:true});});
  await once(server,'listening');
  const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
  function invoke(args) {
    return new Promise((resolve,reject)=>{
      const c=execFile(process.execPath,[cli,...args],{windowsHide:true,timeout:12000,
        env:{USERPROFILE:tmp,LOCALAPPDATA:tmp,SystemRoot:process.env.SystemRoot}},
        (e,out)=>e?reject(e):resolve(JSON.parse(out)));
      c.stdin.end('模拟提问\n');
    });
  }
  assert.equal((await invoke(['status'])).status,'online');
  assert.equal((await invoke(['ask','--send'])).reply,'模拟答复');
  assert.equal((await invoke(['status'])).pending,null);
  assert.equal(count,1);
});
