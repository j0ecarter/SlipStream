import { createServer } from 'node:http';
import { buildApp } from './build.js';
const page = await buildApp();
const port = Number(process.env.PORT || 4173);
const server = createServer((req, res) => {
  if (req.url !== '/' && req.url !== '/Slipstream.html') {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(page);
});
server.on('error', (e) => {
  console.error(e.message + '\nYou can open Slipstream.html directly.');
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log('Simulator at http://127.0.0.1:' + server.address().port));
