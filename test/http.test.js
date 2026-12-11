import assert from 'node:assert/strict';
import {once} from 'node:events';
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
