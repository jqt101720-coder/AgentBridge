import { setTimeout as sleep } from 'node:timers/promises';
import { uuid, valid } from './core.mjs';

export async function request(rpc,args,input,print,{delay=sleep,timeout=300000}={}) {
  const [op,option]=args;
  if (op==='status' && args.length===1) return rpc({op});
  if (op==='forget' && args.length===2 && uuid(option)) return rpc({op,key:option});
  let key;
  if (op==='ask' && option==='--send' && args.length===2) {
    const text=input().replace(/^\uFEFF/,'').trim();
    if (!valid(text)) return {status:'invalid_text'};
    const v=await rpc({op,text,send:true});
    if (v.status!=='submitted') return v;
    key=v.key;
  } else if (op==='resume' && args.length===1) {
    const state=await rpc({op:'status'});
    if (state?.status!=='online') return {status:'check_manually'};
    if (state.pending===null) return {status:'no_pending'};
    if (!uuid(state.pending)) return {status:'check_manually'};
    key=state.pending;
  } else return {status:'usage'};
  const until=Date.now()+timeout;
  while (Date.now()<until) {
    const r=await rpc({op:'poll',key});
    if (r.status==='ok') {
      // Only acknowledge after stdout has accepted the answer.
      await print(r);
      try {
        const ack=await rpc({op:'ack',key});
        if (ack.status!=='cleared') process.stderr.write('Check pending status before sending again.\n');
      } catch { process.stderr.write('Check pending status before sending again.\n'); }
      return;
    }
    if (r.status!=='waiting') return {...r,key};
    await delay(1000);
  }
  return {status:'timeout',key};
}
