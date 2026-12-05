#!/usr/bin/env node
// Lokaler Webserver für das Studio (ohne Abhängigkeiten): http://localhost:5173
// Nötig für die Microsoft-Anmeldung (Redirect-URI http://localhost:5173/redirect.html) und Azure OpenAI.
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..'), port = Number(process.env.PORT) || 5173;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const allow = new Set(['/index.html', '/redirect.html']);
http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  if (!allow.has(p)) { res.writeHead(404); return res.end('Nicht gefunden'); }
  fs.readFile(path.join(root, p), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Nicht gefunden'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log('PSLink Job Studio läuft auf http://localhost:' + port + '  (Beenden: Strg+C)'));
