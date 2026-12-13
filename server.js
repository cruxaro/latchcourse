import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const JS = 'text/javascript; charset=utf-8';
const files = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['web/app.js', JS]],
  ...['isa', 'pipeline', 'oracle', 'examples'].map((name) => [`/core/${name}.js`, [`core/${name}.js`, JS]]),
]);

export function startServer(port = 8089) {
  const server = createServer({requestTimeout: 8_000, headersTimeout: 5_000}, (request, response) => {
    const host = `127.0.0.1:${server.address().port}`;
    if (request.headers.host !== host) {
      response.writeHead(403).end('Use the configured loopback address.');
      return;
    }
    const file = files.get(request.url);
    if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404).end('Page not found.');
      return;
    }
    let contents;
    try {
      contents = readFileSync(new URL(file[0], import.meta.url));
    } catch {
      response.writeHead(503, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      }).end('The Latchcourse installation is incomplete. Reinstall the full package and try again.');
      return;
    }
    response.writeHead(200, {
      'Content-Type': file[1],
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-cache',
    });
    if (request.method === 'HEAD') response.end();
    else response.end(contents);
  });
  return server.listen(port, '127.0.0.1');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const value = process.env.LATCHCOURSE_PORT ?? '8089';
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) throw new Error('LATCHCOURSE_PORT must be between 1 and 65535.');
  const server = startServer(port);
  server.once('listening', () => console.log(`Latchcourse listening at http://127.0.0.1:${port}`));
}
