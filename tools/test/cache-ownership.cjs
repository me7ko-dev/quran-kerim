// Exercise actual activation-side cleanup and offline fetch handlers
// using one shared synthetic CacheStorage, as on GitHub Pages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../sw.js'), 'utf8');
const origin = 'https://example.test';
const base = origin + '/quran-kerim/';
const shell = 'qk-shell-v14';
const data = 'qk-data-v1';
const peers = ['pazaruvai-v3', 'rodopska-ferma-v4', 'muallim-v1', 'unrelated', 'qk-shell-preview'];
const prayer = base + 'data/prayer.json';
const sura = base + 'data/s/1.json';
const index = base + 'index.html';
const js = base + 'js/app.js';

function setup() {
  const handlers = {};
  const maps = new Map();
  let claimed = false;
  let network = async () => { throw Error('offline'); };
  const key = req => new URL(typeof req === 'string' ? req : req.url, base);
  function open(name) {
    if (!maps.has(name)) maps.set(name, new Map());
    const m = maps.get(name);
    return {
      match: async (req, opts = {}) => {
        let u = key(req);
        if (!opts.ignoreSearch) return m.get(u.href)?.clone();
        u.search = '';
        for (const [k,v] of m) {
          const candidate = new URL(k); candidate.search = '';
          if (candidate.href === u.href) return v.clone();
        }
      },
      put: async (req, res) => m.set(key(req).href, res),
    };
  }
  const caches = {
    keys: async () => [...maps.keys()],
    open: async name => open(name),
    delete: async name => maps.delete(name),
    match: async (req, opts) => {
      for (const name of maps.keys()) {
        const res = await open(name).match(req, opts);
        if (res) return res;
      }
    },
  };
  vm.runInNewContext(source, {
    self: { addEventListener: (type, cb) => { handlers[type] = cb; }, clients: { claim: async () => { claimed = true; } } },
    location: { origin }, caches, URL, Request, Response,
    fetch: req => network(req),
    setTimeout: () => 1,
  });
  return {
    add: async (name, url, body) => open(name).put(url, new Response(body)),
    keys: caches.keys,
    activate: async () => {
      let pending;
      handlers.activate({ waitUntil: p => { pending = p; } });
      await pending;
      assert.equal(claimed, true);
    },
    fetch: async (url, mode = 'cors') => {
      let response;
      handlers.fetch({request: { url, mode, method: 'GET' }, respondWith: p => { response = p; }});
      return response;
    },
    online: fn => { network = fn; },
  };
}

test('activation removes only obsolete Quran version caches, preserving peers and current data', async () => {
  const w = setup();
  for (const name of [...peers, 'qk-shell-v13', 'qk-data-v0', shell, data]) {
    await w.add(name, index, name);
  }
  await w.activate();
  assert.deepEqual((await w.keys()).sort(), [...peers, shell, data].sort());
});

test('temporary calendar error cannot use another app cache containing the same URL', async () => {
  const w = setup();
  await w.add(peers[0], prayer, 'peer copy');
  await w.add(shell, prayer, 'own calendar');
  w.online(async () => new Response('unavailable', { status: 503 }));
  assert.equal(await (await w.fetch(prayer)).text(), 'own calendar');
});

test('missing own calendar returns server error even when peer has a copy', async () => {
  const w = setup();
  await w.add(peers[0], prayer, 'peer copy');
  w.online(async () => new Response('unavailable', { status: 503 }));
  assert.equal((await w.fetch(prayer)).status, 503);
});

test('stable Quran data never comes from shell or peer cache', async () => {
  const w = setup();
  await w.add(peers[1], sura, 'peer text');
  await w.add(shell, sura, 'shell text');
  await w.add(data, sura, 'own data');
  assert.equal(await (await w.fetch(sura)).text(), 'own data');
});

test('offline navigation uses the Quran shell, including its index fallback', async () => {
  const w = setup();
  await w.add(peers[2], index, 'peer index');
  await w.add(shell, index, 'own index');
  assert.equal(await (await w.fetch(index, 'navigate')).text(), 'own index');
  assert.equal(await (await w.fetch(base + 'missing', 'navigate')).text(), 'own index');
});

test('offline script accepts its own cached URL, not a peer with matching path/query', async () => {
  const w = setup();
  await w.add(peers[0], js, 'peer script');
  await w.add(shell, js, 'own script');
  assert.equal(await (await w.fetch(js + '?v=14')).text(), 'own script');
});

test('online stable data writes only to the current data cache', async () => {
  const w = setup();
  w.online(async () => new Response('new data'));
  assert.equal(await (await w.fetch(sura)).text(), 'new data');
  assert.deepEqual(await w.keys(), [data]);
  w.online(async () => { throw Error('offline'); });
  assert.equal(await (await w.fetch(sura)).text(), 'new data');
});
