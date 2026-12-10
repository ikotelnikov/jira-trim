const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const body = fs.readFileSync(path.join(__dirname, 'fixture.html'));
http.createServer((req, res) => {
 res.setHeader('Cache-Control', 'no-store');
 res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
 res.writeHead(200, { 'Content-Type': req.url === '/health' ? 'text/plain' : 'text/html; charset=utf-8' });
 res.end(req.url === '/health' ? 'ok' : body);
}).listen(4179, '127.0.0.1');
