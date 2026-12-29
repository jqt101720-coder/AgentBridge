import { bridge } from './core.mjs';
import { request } from './client.mjs';

export async function demo() {
  let job,delta='',answer;
  const rpc=bridge({
    snapshot:()=>({offset:Buffer.byteLength(delta),busy:false,steps:0}),
    pending:()=>job, reserve:v=>{job=v;},clear:()=>{job=null;},isFailed:()=>false,
    delta:()=>delta,
    send:async text=>{
      delta=[
        {type:'USER_INPUT',content:'<USER_REQUEST>\n'+text+'\n</USER_REQUEST>'},
        {type:'PLANNER_RESPONSE',status:'DONE',content:'Use a larger label and a quieter background.'}
      ].map(row=>JSON.stringify(row)).join('\n');
    }
  },{sleep:async()=>{},settle:0});
  const prompt='How can I make this label easier to read?';
  const result=await request(rpc,['ask','--send'],()=>prompt,r=>{answer=r;},{delay:async()=>{}});
  return {mode:'simulation',status:answer?.status ?? result?.status,prompt,reply:answer?.reply};
}
