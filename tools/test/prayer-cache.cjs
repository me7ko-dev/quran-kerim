// Credential-free regression of the real service-worker fetch handler.
// Run: node --test tools/test/prayer-cache.cjs (Node 18+).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../sw.js'), 'utf8');
const calendar = fs.readFileSync(path.join(__dirname, '../../data/prayer.json'), 'utf8');
const origin = 'https://example.test';
const prayer = '/quran-kerim/data/prayer.json';
const json = (body = calendar) => new Response(body, {
  headers: { 'content-type': 'application/json' },
});
const failure = status => new Response('<html>Unavailable</html>', { status });

function worker({ cached, network, requested = prayer }) {
  const handlers = {};
  const entries = new Map(cached ? [[origin + requested, cached]] : []);
  let writes = 0;
  let response;
  const key = req => typeof req === 'string' ? req : req.url;
  const match = async req => entries.get(key(req))?.clone();
  vm.runInNewContext(source, {
    self: { addEventListener: (type, cb) => { handlers[type] = cb; } },
    location: { origin }, URL, Response, Request,
    caches: {
      match,
      open: async () => ({ match, put: async (req, res) => {
        writes++;
        entries.set(key(req), res);
      } }),
    },
    fetch: async () => network(),
    // Deterministic: don't trigger the separate slow-network timer.
    setTimeout: () => 1,
  });
  handlers.fetch({
    request: new Request(origin + requested),
    respondWith: p => { response = p; },
  });
  return { response, match: () => match(origin + requested), writes: () => writes };
}

test('503 with an existing calendar returns its original JSON and checked date', async () => {
  const w = worker({ cached: json(), network: () => failure(503) });
  const result = await w.response;
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), JSON.parse(calendar));
  assert.equal(w.writes(), 0);
});

test('502 and 504 also recover the cached calendar', async () => {
  for (const status of [502, 504]) {
    const w = worker({ cached: json(), network: () => failure(status) });
    assert.ok((await (await w.response).text()) === calendar, 'expected original calendar bytes');
    assert.equal(w.writes(), 0);
  }
});

test('successful fresh calendar wins and replaces the cached copy', async () => {
  const fresh = { ...JSON.parse(calendar), checked: '2026-12-28' };
  const w = worker({ cached: json(), network: () => json(JSON.stringify(fresh)) });
  assert.deepEqual(await (await w.response).json(), fresh);
  assert.deepEqual(await (await w.match()).json(), fresh);
  assert.equal(w.writes(), 1);
});

test('rejected network still returns the cached calendar', async () => {
  const w = worker({ cached: json(), network: () => { throw new Error('offline'); } });
  assert.ok((await (await w.response).text()) === calendar, 'expected original calendar bytes');
  assert.equal(w.writes(), 0);
});

test('503 without cached data remains a failure, never invented prayer times', async () => {
  const w = worker({ network: () => failure(503) });
  assert.equal((await w.response).status, 503);
  assert.equal(w.writes(), 0);
});

test('404 on the calendar and 503 on a different resource retain existing behavior', async () => {
  for (const [status, requested] of [[404, prayer], [503, '/quran-kerim/js/app.js']]) {
    const w = worker({ requested, cached: json(), network: () => failure(status) });
    assert.equal((await w.response).status, status);
    assert.equal(w.writes(), 0);
  }
});

test('real prayer module can load the recovered calendar for Ribnovo without changing its source date', async () => {
  // Import the unchanged browser ESM source even in Node versions that do
  // not autodetect ES modules in a package without a type field.
  const moduleSource = fs.readFileSync(path.join(__dirname, '../../js/prayer.js'));
  const url = 'data:text/javascript;base64,' + moduleSource.toString('base64');
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => json();
    const online = await import(url + '#baseline');
    await online.loadPrayer();
    const ribnovo = { name: 'Рибново', type: 1, lat: 41.5586, lon: 23.8339 };
    const baseline = online.timesFor(ribnovo, 2026, 12, 28).times;
    const date = online.checkedOn();
    const w = worker({ cached: json(), network: () => failure(503) });
    global.fetch = async () => w.response;
    const recovered = await import(url + '#recovered');
    await recovered.loadPrayer();
    assert.equal(recovered.checkedOn(), date);
    assert.deepEqual(recovered.timesFor(ribnovo, 2026, 12, 28).times, baseline);
  } finally {
    global.fetch = originalFetch;
  }
});
