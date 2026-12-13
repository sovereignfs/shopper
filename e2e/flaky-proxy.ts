// A network a test can break, as a process of its own: `PORTS.flaky` passes everything on to the instance at `PORTS.flakyApp`, and on `PORTS.flakyControl`
// a test says what it does (POST /mode, `up`, `stalled` or `broken`), asks what was requested of it (GET /seen, emptied by each change of mode) and the
// webServer waits on it (GET /health). `stalled` takes a request and never answers, as a weak signal in a shop does while the device says it is online;
// `broken` answers 502, as a reverse proxy does in front of an instance that is down. Run by playwright.config.ts; Node strips the types itself.
import { createServer, request } from 'node:http';
import { PORTS } from './ports.ts';

let mode: 'up' | 'stalled' | 'broken' = 'up';
let seen: string[] = [];

createServer((incoming, answer) => {
  seen.push(`${incoming.method} ${incoming.url}`);
  if (mode === 'stalled') return;
  if (mode === 'broken') {
    answer.writeHead(502, { 'content-type': 'text/html' }).end('<h1>502 Bad Gateway</h1>');
    return;
  }
  const onward = request(
    {
      host: '127.0.0.1',
      port: PORTS.flakyApp,
      method: incoming.method,
      path: incoming.url,
      headers: incoming.headers,
    },
    (reply) => {
      answer.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(answer);
    },
  );
  onward.on('error', () => answer.writeHead(502).end());
  incoming.pipe(onward);
}).listen(PORTS.flaky);

createServer((incoming, answer) => {
  if (incoming.method === 'GET' && incoming.url === '/health') {
    answer.writeHead(200).end('ok');
  } else if (incoming.method === 'GET' && incoming.url === '/seen') {
    answer.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(seen));
  } else if (incoming.method === 'POST' && incoming.url === '/mode') {
    let body = '';
    incoming.on('data', (chunk) => (body += chunk));
    incoming.on('end', () => {
      mode = JSON.parse(body) as typeof mode;
      seen = [];
      answer.writeHead(204).end();
    });
  } else {
    answer.writeHead(404).end();
  }
}).listen(PORTS.flakyControl);
