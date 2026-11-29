'use strict';
// Local test: VLESS over WS to example.com:80, expect HTTP 200 through the tunnel.
// UUID from env, same value the server was started with.
const { randomUUID } = require('crypto');
const WebSocket = require('ws');

const UUID = process.env.UUID;
if (!UUID) { console.error('UUID env required'); process.exit(2); }
const PORT = process.env.PORT || '3000';
const WS_PATH = process.env.WS_PATH || '/vless';

function uuidBytes(uuid) {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

async function main() {
  // 1. health check
  const health = await fetch(`http://127.0.0.1:${PORT}/health`);
  console.log('health:', health.status, await health.text());
  const home = await fetch(`http://127.0.0.1:${PORT}/`);
  console.log('home:', home.status, (await home.text()).slice(0, 60).replace(/\n/g, ' '));

  // 2. VLESS handshake: [0][uuid16][addonLen 0][cmd 1 TCP][port][addrType 2 domain][len][host] + HTTP GET
  // TARGET_HOST/TARGET_PORT default to example.com:80; set to 127.0.0.1:<port> for a local loopback test
  // (this VM blocks direct outbound TCP, so loopback is the way to verify the relay itself).
  const host = process.env.TARGET_HOST || 'example.com';
  const targetPort = parseInt(process.env.TARGET_PORT || '80', 10);
  const hostHeader = host === '127.0.0.1' ? '127.0.0.1' : host;
  const header = Buffer.concat([
    Buffer.from([0]),
    uuidBytes(UUID),
    Buffer.from([0]), // addon len
    Buffer.from([1]), // TCP
    Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]),
    Buffer.from([2, host.length]),
    Buffer.from(host, 'utf8'),
  ]);
  const payload = Buffer.from(`GET / HTTP/1.1\r\nHost: ${hostHeader}\r\nConnection: close\r\n\r\n`);
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}${WS_PATH}`);
  let got = Buffer.alloc(0);
  let headerChecked = false;
  const timeout = setTimeout(() => { console.error('TIMEOUT waiting for response'); process.exit(1); }, 15000);
  ws.on('open', () => ws.send(Buffer.concat([header, payload])));
  ws.on('message', (data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!headerChecked) {
      headerChecked = true;
      console.log('vless response header:', [...buf.slice(0, 2)]);
      got = Buffer.concat([got, buf.slice(2)]);
    } else {
      got = Buffer.concat([got, buf]);
    }
    const text = got.toString('utf8');
    if (/HTTP\/1\.1 200/.test(text)) {
      clearTimeout(timeout);
      console.log('VLESS TUNNEL OK: got HTTP 200, target was', host + ':' + targetPort, 'bytes:', got.length);
      console.log(text.split('\r\n').slice(0, 3).join(' | '));
      ws.close();
      process.exit(0);
    }
  });
  ws.on('error', (e) => { clearTimeout(timeout); console.error('ws error:', e.message); process.exit(1); });
  ws.on('close', (code) => {
    clearTimeout(timeout);
    const text = got.toString('utf8');
    if (/HTTP\/1\.1 200/.test(text)) { console.log('VLESS TUNNEL OK (on close)'); process.exit(0); }
    console.error('ws closed early, code', code, 'got:', JSON.stringify(text.slice(0, 200)));
    process.exit(1);
  });
}
main().catch((e) => { console.error(e); process.exit(1); });
