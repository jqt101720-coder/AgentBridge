import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';

export const uuid = s => typeof s === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
export const digest = s => createHash('sha256').update(s.replace(/\r\n/g, '\n').trim()).digest('hex');
export function valid(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= 12000 &&
    !/^\s*-|\0|<\/?USER_REQUEST>/i.test(text);
}

// The recorded offset is a byte position. Never scan the previous conversation.
export function match(delta, expected) {
  let own = false, answer = null;
  for (const line of delta.split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { return {status:'waiting'}; }
    if (!row?.type) return {status:'check_manually'};
    if (row.type === 'USER_INPUT') {
      const m = typeof row.content === 'string' &&
        row.content.match(/^<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
      if (own || !m || digest(m[1]) !== expected) return {status:'interleaved'};
      own = true;
    }
    if (own) {
      answer = row.type === 'PLANNER_RESPONSE' && row.status === 'DONE' &&
        typeof row.content === 'string' && row.content.trim() ? row.content : null;
    }
  }
  return answer ? {status:'candidate', reply:answer} : {status:'waiting'};
}

export function bridge(io, {sleep=pause, now=Date.now, settle=4000}={}) {
  let active = false, starting = false, stable;
  async function ask(q, connected) {
    if (q.send !== true || !valid(q.text)) return {status:'invalid_request'};
    if (starting || active || io.pending()) return {status:'busy'};
    starting = true;
    try {
      const first = io.snapshot();
      if (first.busy) return {status:'busy'};
      await sleep(800);
      const last = io.snapshot();
      if (!connected() || last.busy || last.offset !== first.offset || last.steps !== first.steps)
        return {status:'changed'};
      const job = {key:randomUUID(), offset:first.offset, hash:digest(q.text), at:now()};
      // Commit before launching. A crash can require manual review, never automatic replay.
      io.reserve(job);
      active = true;
      Promise.resolve().then(() => io.send(q.text.trim())).catch(() => {
        if (io.pending()?.key === job.key) io.failed(job.key);
      }).catch(() => {}).finally(() => { active = false; });
      return {status:'submitted', key:job.key};
    } finally { starting = false; }
  }
  return async (q, connected=()=>true) => {
    try {
      if (q.op === 'ask') return await ask(q, connected);
      const job = io.pending();
      if (q.op === 'status') return {status:'online', busy:active || starting || io.snapshot().busy,
        pending:job?.key ?? null};
      if (!job) return {status:'no_pending'};
      if (q.key !== job.key) return {status:'wrong_key'};
      if (q.op === 'ack' || q.op === 'forget') {
        if (active || starting) return {status:'busy'};
        if (q.op === 'ack' && (!stable?.delivered || stable.key !== job.key))
          return {status:'not_delivered'};
        io.clear(job.key);
        stable = undefined;
        return {status:'cleared'};
      }
      if (q.op !== 'poll') return {status:'invalid_request'};
      const info = io.snapshot();
      if (info.busy || active) { stable = undefined; return {status:'waiting'}; }
      const r = match(io.delta(job.offset, info.offset), job.hash);
      if (r.status !== 'candidate') {
        stable = undefined;
        return r.status === 'waiting' && io.isFailed(job.key) ? {status:'delivery_uncertain'} : r;
      }
      const hash = digest(r.reply);
      if (stable?.key !== job.key || stable.hash !== hash)
        stable = {key:job.key, hash, since:now()};
      if (now() - stable.since < settle) return {status:'waiting'};
      stable.delivered = true;
      return {status:'ok', key:job.key, reply:r.reply};
    } catch {
      return {status:'check_manually'};
    }
  };
}
