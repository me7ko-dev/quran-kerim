// Test the actual browser module without a network or a real clock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../../js/prayer.js'));
const calendar = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/prayer.json')));
const [year, month, day] = calendar.checked.split('-').map(Number);
const checked = `${day}.${month}.${year} г.`;
let id = 0;
const json = (body = calendar) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
async function fixture(fn, run) {
  const saved = { fetch: global.fetch, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout };
  const deadlines = new Map();
  let requests = 0, timer = 0, signal;
  global.fetch = (url, opts) => { requests++; signal = opts?.signal; return fn(url, opts); };
  global.setTimeout = (cb, ms) => { deadlines.set(++timer, { cb, ms }); return timer; };
  global.clearTimeout = n => deadlines.delete(n);
  try {
    const mod = await import('data:text/javascript;base64,' + src.toString('base64') + '#' + ++id);
    await run(mod, {
      requests: () => requests, signal: () => signal, pendingTimers: () => deadlines.size,
      expire() { assert.equal(deadlines.size, 1, 'one shared deadline'); const [entry] = deadlines.values(); assert.equal(entry.ms, 8000); entry.cb(); },
    });
  } finally { Object.assign(global, saved); }
}

test('503 JSON error is not accepted as calendar; retry retrieves real data', async () => {
  let first = true;
  await fixture(async () => first ? (first = false, new Response('{"error":"unavailable"}', { status: 503 })) : json(), async (p, net) => {
    await assert.rejects(p.loadPrayer());
    assert.equal(net.pendingTimers(), 0);
    assert.deepEqual(await p.loadPrayer(), calendar);
    assert.equal(net.requests(), 2);
    assert.equal(p.checkedOn(), checked);
  });
});

test('one stalled load is shared, expires, aborts, and permits retry', async () => {
  let release, first = true;
  await fixture(() => first ? (first = false, new Promise(r => { release = r; })) : Promise.resolve(json()), async (p, net) => {
    const a = p.loadPrayer(), b = p.loadPrayer();
    const results = Promise.allSettled([a, b]);
    assert.equal(net.requests(), 1);
    const signal = net.signal();
    net.expire();
    const settled = await results;
    assert.ok(settled.every(x => x.status === 'rejected'));
    assert.equal(signal.aborted, true);
    assert.equal(net.pendingTimers(), 0);
    assert.deepEqual(await p.loadPrayer(), calendar);
    release(json({ ...calendar, checked: '2026-01-01' }));
    await new Promise(setImmediate); // late completion must not overwrite data
    assert.equal(p.checkedOn(), checked);
    assert.equal(net.requests(), 2);
  });
});

test('deadline also bounds pending response body and releases retry', async () => {
  let first = true;
  await fixture(async () => first ? (first = false, { ok: true, json: () => new Promise(() => {}) }) : json(), async (p, net) => {
    const pending = p.loadPrayer();
    const result = pending.then(() => 'success', () => 'failed');
    await new Promise(setImmediate);
    net.expire();
    assert.equal(await result, 'failed');
    assert.equal(net.pendingTimers(), 0);
    assert.deepEqual(await p.loadPrayer(), calendar);
  });
});

test('normal valid response is reused without extra requests', async () => {
  await fixture(async () => json(), async (p, net) => {
    const both = await Promise.all([p.loadPrayer(), p.loadPrayer()]);
    assert.deepEqual(both[0], calendar);
    assert.equal(both[0], both[1]);
    assert.equal(net.pendingTimers(), 0);
    assert.equal(await p.loadPrayer(), both[0]);
    assert.equal(net.requests(), 1);
  });
});

test('HTTP 200 with a non-calendar JSON object is not retained', async () => {
  let first = true;
  await fixture(async () => first ? (first = false, json({ message: 'maintenance' })) : json(), async (p, net) => {
    await assert.rejects(p.loadPrayer(), /Invalid prayer calendar/);
    assert.deepEqual(await p.loadPrayer(), calendar);
    assert.equal(net.requests(), 2);
  });
});

// Exercise the unmodified renderPrayer function text with narrow DOM stubs.
// This is an entry-point regression, not a rendered/visual browser test.
const app = fs.readFileSync(path.join(__dirname, '../../js/app.js'), 'utf8');
const renderSource = app.slice(app.indexOf('async function renderPrayer()'), app.indexOf('\nfunction askPlace('));
function screen(loadPrayer) {
  const vm = require('node:vm');
  const route = { name: 'prayer' }, loader = { outerHTML: '' }, retry = {}, locate = {};
  const view = { innerHTML: '', querySelector: () => loader };
  let selections = 0;
  const context = {
    P: { loadPrayer }, route, view, icon: () => '',
    clearInterval: () => {}, prayerTimer: 0, prayerSeq: 0,
    $: selector => selector === '#prayerRetry' ? retry : locate,
    locate: () => {}, store: { get: () => null }, askPlace: () => { selections++; },
  };
  vm.runInNewContext(renderSource, context);
  return { render: context.renderPrayer, route, loader, retry, selections: () => selections };
}

test('prayer page displays a retry button and recovers after a good response', async () => {
  let first = true;
  const s = screen(async () => { if (first) { first = false; throw new Error('HTTP 503'); } return calendar; });
  await s.render();
  assert.match(s.loader.outerHTML, /Календарът за намаз не се зареди/);
  assert.match(s.loader.outerHTML, /prayerRetry/);
  assert.equal(s.selections(), 0);
  assert.equal(typeof s.retry.onclick, 'function');
  await s.retry.onclick();
  assert.equal(s.selections(), 1);
});

test('failure after navigating away does not overwrite the next page', async () => {
  let fail;
  const s = screen(() => new Promise((_, reject) => { fail = reject; }));
  const pending = s.render();
  s.route.name = 'home';
  fail(new Error('timeout'));
  await pending;
  assert.equal(s.loader.outerHTML, '');
  assert.equal(s.retry.onclick, undefined);
});
