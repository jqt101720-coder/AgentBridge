import net from 'node:net';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const nonce = () => randomBytes(32).toString('hex');
const mac = (key, data) => createHmac('sha256', Buffer.from(key,'hex')).update(data).digest('hex');
const same = (a,b) => typeof a === 'string' && /^[0-9a-f]{64}$/.test(a) &&
  timingSafeEqual(Buffer.from(a,'hex'), Buffer.from(b,'hex'));
export const endpoint = key => '\\\\.\\pipe\\agentbridge-' + mac(key,'address').slice(0,32);
const send = (socket,obj) => socket.write(JSON.stringify(obj)+'\n');

function lines(socket, limit, onLine) {
  let buf='';
  socket.setEncoding('utf8');
  socket.setTimeout(8000,()=>socket.destroy());
  socket.on('data',chunk=>{
    buf+=chunk;
    if (buf.length>limit) return socket.destroy();
    try {
      while (buf.includes('\n')) {
        const end=buf.indexOf('\n'), raw=buf.slice(0,end);
        buf=buf.slice(end+1);
        onLine(JSON.parse(raw));
      }
    } catch { socket.destroy(); }
  });
}

// Authenticate both peers before sending a prompt. A fresh challenge binds each request.
export function listen(address,key,handler) {
  const server=net.createServer(socket=>{
    socket.on('error',()=>socket.destroy());
    const challenge=nonce();
    let phase=0;
    lines(socket,100000,m=>{
      if (phase===0 && typeof m.hello==='string' && /^[a-f0-9]{64}$/.test(m.hello)) {
        phase=1;
        send(socket,{challenge,proof:mac(key,'server:'+m.hello+challenge)});
      } else if (phase===1 && same(m.proof,mac(key,'call:'+challenge+JSON.stringify(m.body)))) {
        phase=2;
        Promise.resolve().then(()=>handler(m.body,()=>!socket.destroyed)).then(body=>{
          if (!socket.destroyed) socket.end(JSON.stringify({body,proof:mac(key,'reply:'+challenge+JSON.stringify(body))})+'\n');
        }).catch(()=>socket.destroy());
      } else socket.destroy();
    });
  });
  server.maxConnections=12;
  server.listen(address);
  return server;
}
export function call(address,key,body) {
  return new Promise((resolve,reject)=>{
    const socket=net.connect(address);
    const hello=nonce();
    let challenge;
    socket.on('connect',()=>send(socket,{hello}));
    socket.on('close',()=>reject(Error('offline')));
    socket.on('error',()=>reject(Error('offline')));
    lines(socket,10*1024*1024,m=>{
      if (!challenge && typeof m.challenge==='string' && /^[a-f0-9]{64}$/.test(m.challenge) &&
          same(m.proof,mac(key,'server:'+hello+m.challenge))) {
        challenge=m.challenge;
        send(socket,{body,proof:mac(key,'call:'+challenge+JSON.stringify(body))});
      } else if (challenge && same(m.proof,mac(key,'reply:'+challenge+JSON.stringify(m.body)))) {
        resolve(m.body);
        socket.end();
      } else socket.destroy();
    });
  });
}
