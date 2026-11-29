// field-notes: a simple notes web app + VLESS over WebSocket endpoint.
// Runs on Synteq Apps (long-running microVM, HTTPS gateway, $PORT).
// VLESS is only enabled when the UUID env var is set; without it the
// notes UI and /health keep working and the tunnel rejects connections.
'use strict';

const http = require('http');
const net = require('net');
const { WebSocketServer } = require('ws');

const PORT = parseInt(process.env.PORT || '3000', 10);
const WS_PATH = process.env.WS_PATH || '/vless';
const UUID = (process.env.UUID || '').trim();

function uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null;
  return Buffer.from(hex, 'hex');
}
const EXPECTED_UUID = UUID ? uuidToBytes(UUID) : null;
if (UUID && !EXPECTED_UUID) {
  console.error('[field-notes] ERROR: UUID env var is not a valid UUID, VLESS disabled');
} else if (!UUID) {
  console.error('[field-notes] WARNING: UUID env var is not set, VLESS disabled; / and /health still work');
} else {
  console.log('[field-notes] VLESS enabled on path', WS_PATH);
}

const NOTES_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Field Notes · 野外笔记</title>
<style>
body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:720px;margin:40px auto;padding:0 16px;color:#222;background:#fafaf7}
h1{font-size:24px}textarea{width:100%;height:220px;font-size:15px;padding:10px;box-sizing:border-box}
button{padding:8px 16px;font-size:15px;cursor:pointer;margin-right:8px}
ul{padding-left:20px}.muted{color:#888;font-size:13px}
</style></head><body>
<h1>Field Notes · 野外笔记</h1>
<p class="muted">随手记，保存在本机浏览器里。</p>
<textarea id="t" placeholder="写点什么……"></textarea><br><br>
<button onclick="save()">保存一条</button>
<button onclick="clearAll()">清空</button>
<ul id="list"></ul>
<script>
function load(){return JSON.parse(localStorage.getItem('field-notes')||'[]')}
function render(){document.getElementById('list').innerHTML=load().map(function(n){return '<li>'+n.replace(/</g,'&lt;')+'</li>'}).join('')}
function save(){var v=document.getElementById('t').value.trim();if(!v)return;var a=load();a.unshift(new Date().toLocaleString()+' — '+v);localStorage.setItem('field-notes',JSON.stringify(a));document.getElementById('t').value='';render()}
function clearAll(){localStorage.removeItem('field-notes');render()}
render();
</script></body></html>`;

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(NOTES_HTML);
  } else if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  let path = '/';
  try { path = new URL(req.url, 'http://localhost').pathname; } catch (e) { /* ignore */ }
  if (path !== WS_PATH) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  if (!EXPECTED_UUID) { ws.close(1008, 'vless disabled: UUID not configured'); return; }
  let tcp = null;
  let headerParsed = false;
  const pending = [];

  ws.on('message', (data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!headerParsed) {
      headerParsed = true;
      try {
        // VLESS request: [version:1][uuid:16][addonLen:1][addon][cmd:1][port:2][addrType:1][addr...]
        if (buf.length < 1 + 16 + 1 + 1 + 2 + 1) throw new Error('header too short');
        const version = buf[0];
        const clientUuid = buf.slice(1, 17);
        if (!clientUuid.equals(EXPECTED_UUID)) { ws.close(1008, 'bad uuid'); return; }
        let off = 17;
        const addonLen = buf[off]; off += 1 + addonLen;
        const cmd = buf[off]; off += 1;
        if (cmd !== 1) { ws.close(1008, 'only TCP supported'); return; } // 1=TCP, 2=UDP, 3=MUX
        const port = buf.readUInt16BE(off); off += 2;
        const addrType = buf[off]; off += 1;
        let host;
        if (addrType === 1) { // IPv4
          host = Array.from(buf.slice(off, off + 4)).join('.'); off += 4;
        } else if (addrType === 2) { // domain
          const len = buf[off]; off += 1;
          host = buf.slice(off, off + len).toString('utf8'); off += len;
        } else if (addrType === 3) { // IPv6
          const parts = [];
          for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(off + i).toString(16));
          host = parts.join(':'); off += 16;
        } else { ws.close(1008, 'bad address type'); return; }
        const firstPayload = buf.slice(off);
        // VLESS response header: [version:1][addonLen:1=0]
        ws.send(Buffer.from([version, 0]));
        tcp = net.connect(port, host, () => {
          if (firstPayload.length) tcp.write(firstPayload);
          for (const chunk of pending) tcp.write(chunk);
          pending.length = 0;
        });
        tcp.on('data', (chunk) => { if (ws.readyState === ws.OPEN) ws.send(chunk); });
        tcp.on('error', (err) => { console.error('[vless] tcp error', host, port, err.message); ws.close(1011, 'tcp error'); });
        tcp.on('close', () => { if (ws.readyState === ws.OPEN) ws.close(); });
      } catch (err) {
        console.error('[vless] handshake error:', err.message);
        ws.close(1008, 'bad handshake');
      }
      return;
    }
    if (tcp) tcp.write(buf);
    else pending.push(buf);
  });

  ws.on('close', () => { if (tcp) tcp.destroy(); });
  ws.on('error', () => { if (tcp) tcp.destroy(); });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[field-notes] listening on 0.0.0.0:${PORT}, ws path ${WS_PATH}`);
});
