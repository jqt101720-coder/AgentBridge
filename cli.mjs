import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { bridge } from './lib/core.mjs';
import { endpoint, listen, call } from './lib/pipe.mjs';
import { request } from './lib/client.mjs';
import { demo } from './lib/demo.mjs';

const args=process.argv.slice(2);
const print=v=>new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(v)+'\n',e=>e?reject(e):resolve()));
const help={status:'help',commands:['demo','find "Exact title"','bind UUID "Exact title"',
  'status','ask --send (UTF-8 stdin)','resume','forget REQUEST_UUID']};

async function main() {
  const [op,a,b]=args;
  if (!op || op==='--help' || op==='help') return help;
  if (op==='demo') return demo();
  if (process.platform!=='win32') return {status:'windows_required'};
  const {paths,find,bind,binding,adapter}=await import('./lib/windows.mjs');
  const p=paths(process.env.USERPROFILE,process.env.LOCALAPPDATA);
  if (op==='find' && args.length===2) return {status:'matches',matches:find(p,a)};
  if (op==='bind' && args.length===3) return bind(p,a,b,fileURLToPath(import.meta.url));
  if (!fs.existsSync(p.file)) return {status:'not_bound'};
  const config=binding(p),key=config.channel, address=endpoint(key);
  if (op==='serve') {
    if (!process.env.ANTIGRAVITY_LS_ADDRESS) return {status:'sidecar_required'};
    await once(listen(address,key,bridge(adapter(p,config))),'listening');
    return;
  }
  try {
    return await request(q=>call(address,key,q),args,()=>{
      if (process.stdin.isTTY) throw Error();
      return fs.readFileSync(0,'utf8');
    },print);
  } catch { return {status:'offline_or_interrupted',next:'Check status and resume. Do not resend.'}; }
}
try {
  const result=await main();
  if (result) {
    await print(result);
    if (!['ok','online','help','matches','bound','cleared'].includes(result.status)) process.exitCode=1;
  }
} catch { process.exitCode=1; process.stderr.write('{"status":"check_local_setup"}\n'); }
