import assert from 'node:assert/strict';
import {once} from 'node:events';
import {copyFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {startServer} from '../server.js';

test('loopback server loads only approved app assets and never receives source edits', async (t) => {
  const server = startServer(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  assert.equal(server.address().address, '127.0.0.1');
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await page.text(), /CPU pipeline lab/);
  const core = await fetch(base + '/core/oracle.js');
  assert.match(await core.text(), /function interpret/);
  assert.equal((await fetch(base + '/test/pipeline.test.js')).status, 404);
  assert.equal((await fetch(base + '/run', {method: 'POST', body: 'ebreak'})).status, 404);
});

test('a missing bundled module produces a diagnostic without closing the lab', async (t) => {
  const installation = await mkdtemp(join(tmpdir(), 'latchcourse-install-'));
  t.after(() => rm(installation, {recursive: true, force: true}));
  await mkdir(join(installation, 'web'));
  await copyFile(new URL('../server.js', import.meta.url), join(installation, 'server.mjs'));
  await copyFile(new URL('../web/index.html', import.meta.url), join(installation, 'web/index.html'));
  const {startServer: startInstalledServer} = await import(pathToFileURL(join(installation, 'server.mjs')));
  const server = startInstalledServer(0);
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await once(server, 'listening');

  const base = `http://127.0.0.1:${server.address().port}`;
  const absentModule = base + '/core/oracle.js';
  assert.equal((await fetch(absentModule, {method: 'HEAD'})).status, 503);
  const response = await fetch(absentModule, {signal: AbortSignal.timeout(2000)});
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(await response.text(), /installation is incomplete/);
  assert.equal((await fetch(base)).status, 200);
});
