import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { uuid } from './core.mjs';

const run = promisify(execFile);
const exists = fs.existsSync;
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const create = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2), {flag:'wx'});
export function paths(home, local) {
  const base = path.join(home, '.gemini', 'antigravity');
  const dir = path.join(local, 'AgentBridge-Preview');
  const sidecar = path.join(home, '.gemini','config','sidecars','agentbridge-preview');
  return {dir, sidecar, base, file:path.join(dir,'binding.json'),
    manifest:path.join(sidecar,'sidecar.json'),
    pending:path.join(dir,'pending.json'),
    exe:path.join(local,'Programs','antigravity','resources','bin','language_server.exe')};
}

function query(p, sql, value) {
  const url = pathToFileURL(path.join(p.base,'conversation_summaries.db'));
  url.search = '?mode=ro&immutable=1';
  const db = new DatabaseSync(url.href,{readOnly:true});
  try { return db.prepare(sql).all(value); } finally { db.close(); }
}
export function find(p,title) {
  if (!title?.trim()) throw Error();
  return query(p, 'SELECT conversation_id AS id, title, project_id AS project ' +
    'FROM conversation_summaries WHERE title=? AND coalesce(parent_conversation_id,\'\')=\'\'', title);
}

export function adapter(p,b) {
  if (!uuid(b.id)) throw Error();
  const log = path.join(p.base,'brain',b.id,'.system_generated','logs','transcript.jsonl');
  const failed = key => {
    if (!uuid(key)) throw Error();
    return path.join(p.dir,key+'.failed');
  };
  return {
    snapshot() {
      const [r] = query(p, 'SELECT title, project_id, parent_conversation_id, step_count, ' +
        'not_fully_idle FROM conversation_summaries WHERE conversation_id=?', b.id);
      if (!r || r.title !== b.title || r.project_id !== b.project || r.parent_conversation_id ||
          !exists(p.exe) || !Number.isInteger(r.step_count)) throw Error();
      return {busy:r.not_fully_idle !== 0, steps:r.step_count, offset:fs.statSync(log).size};
    },
    pending:()=>exists(p.pending) ? read(p.pending) : null,
    reserve:job=>create(p.pending,job),
    failed:key=>create(failed(key),true),
    isFailed:key=>exists(failed(key)),
    clear(key) {
      if (read(p.pending).key !== key) throw Error();
      fs.rmSync(failed(key),{force:true});
      fs.unlinkSync(p.pending);
    },
    delta(offset,end) {
      const size = end-offset;
      if (!Number.isSafeInteger(offset) || offset<0 || size<0 || size>8*1024*1024) throw Error();
      const fd = fs.openSync(log,'r');
      try {
        const buf = Buffer.alloc(size);
        if (fs.readSync(fd,buf,0,size,offset) !== size) throw Error();
        return buf.toString('utf8');
      } finally { fs.closeSync(fd); }
    },
    async send(text) {
      const {stdout} = await run(p.exe,['agentapi','send-message','--as-user',b.id,text],
        {shell:false, windowsHide:true, timeout:300000, maxBuffer:4*1024*1024});
      let result;
      try { result=JSON.parse(stdout); } catch { /* Some builds return plain text. */ }
      if (result?.error) throw Error();
    }
  };
}

export function bind(p,id,title,entry) {
  if (!uuid(id) || exists(p.sidecar) || exists(p.dir)) return {status:'invalid_or_exists'};
  const target = find(p,title).find(r=>r.id===id);
  if (!target) return {status:'target_mismatch'};
  adapter(p,target).snapshot();
  const b={...target, channel:randomBytes(32).toString('hex')};
  fs.mkdirSync(path.dirname(p.sidecar),{recursive:true});
  fs.mkdirSync(p.dir);
  try {
    create(p.file,b);
    fs.mkdirSync(p.sidecar);
    create(p.manifest,{display_name:'AgentBridge Preview',command:process.execPath,
      args:[entry,'serve'],restart_policy:'on-failure'});
  } catch {
    // Remove only artifacts created by this invocation. Never overwrite other settings.
    if (exists(p.file) && read(p.file).channel === b.channel) fs.unlinkSync(p.file);
    try { fs.rmdirSync(p.dir); } catch {}
    throw Error();
  }
  return {status:'bound',next:'Enable AgentBridge Preview in Antigravity Automations.'};
}
export function binding(p) {
  const b=read(p.file);
  if (!uuid(b.id)||!/^[a-f0-9]{64}$/.test(b.channel)) throw Error();
  return b;
}
