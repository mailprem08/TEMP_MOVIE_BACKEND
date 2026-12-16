const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createApp } = require('./server');
const fileSource = require('./video-source');

test('both APIs on one server, original fixture and fresh mapping response', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'merged-backend-'));
    const mappingFile = path.join(dir, 'sourceMapping.json');
    const mapping = { test: { baseUrl: 'https://example.test', 'x-demo': 'one', Cookie: '' } };
    await fs.writeFile(mappingFile, JSON.stringify(mapping));
    const server = await new Promise(resolve => {
        const s = createApp(mappingFile).listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await fs.rm(dir, { recursive: true, force: true });
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const suffix of ['MV-002', 'SE-98?ep=23', 'other']) {
        const r = await fetch(base + '/api/videos/' + suffix);
        assert.equal(r.status, 200);
        assert.deepEqual(await r.json(), { sources: [fileSource] });
    }
    const endpoint = base + '/api/source-mapping';
    const first = await fetch(endpoint);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await first.json(), mapping);
    const updated = { test: { ...mapping.test, 'x-demo': 'two' } };
    await fs.writeFile(mappingFile, JSON.stringify(updated));
    assert.deepEqual(await (await fetch(endpoint)).json(), updated);
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 405);
    await fs.writeFile(mappingFile, 'invalid');
    assert.equal((await fetch(endpoint)).status, 500);
    assert.equal((await fetch(base + '/health')).status, 200);
    assert.equal((await fetch(base + '/unknown')).status, 404);
});
