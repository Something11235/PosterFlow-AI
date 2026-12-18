import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHealthStore, filterHealthRows, healthChanges, healthDuration, healthRate, healthModelName, rateStatus, summarizeHealth, timeRanges,
} from '../src/lib/adminModelHealth.js';

const platform = {
  source:'platform', model:'gemini-nano-banana-3', calls:12, users:4, pending:0,
  success:8, valid:10, success_rate:80, timed:7, avg_ms:2250, max_ms:20500,
  failures:{upstream:2, content:1, invalid:1}, status:'unstable', paused:false, can_pause:true,
};
const own = {...platform, source:'custom', calls:31, can_pause:false};
const ok = data => ({ok:true, json:async () => data});
const admin = {Authorization:'Bearer synthetic-fixture'};

test('monitor weighs platform samples, skips empty periods and separates live ratings', () => {
  const row = {...platform, buckets:[null, {valid:8,success:8}, {valid:2,success:0}]};
  const healthy = {...row, status:'down', success:90, valid:100, buckets:[{valid:100,success:90},null]};
  const sparse = {...row, success:1, valid:1, buckets:[{valid:1,success:1}]};
  const stats = summarizeHealth([row,healthy,sparse,own],5);
  assert.equal(stats.success,99);
  assert.equal(stats.valid,111);
  assert.equal(stats.stable,1);
  assert.deepEqual(stats.changed,[platform.model]);
  assert.equal(summarizeHealth([own],5).valid,0);
  assert.deepEqual([rateStatus(0,0),rateStatus(0,1),rateStatus(3,5),rateStatus(9,10)],
    ['empty','down','unstable','healthy']);
});

test('timelines use the uncached report end in Beijing time across midnight', () => {
  const end = '2026-12-17T16:05:00Z';
  assert.deepEqual([1,6,24,168].map(hours=>timeRanges(end,hours).length),[12,18,24,21]);
  assert.match(timeRanges(end,6).at(-1),/12\/17 23:45 – 12\/18 00:05/);
  assert.match(timeRanges(end,1)[0],/12\/17 23:05 – 23:10/);
  assert.deepEqual(timeRanges(null,6),[]);
});

test('health filters use labels or IDs locally and show actionable rows first', () => {
  const rows = [
    own, {...platform, model:'seed-audio-1.5', status:'insufficient', calls:0, valid:0},
    {...platform, model:'gpt-6.3-astra', status:'healthy', calls:3000},
    {...platform, model:'flowmusic', status:'healthy', paused:true},
    platform, {...platform, model:'suno', status:'down', calls:2},
  ];
  assert.deepEqual(filterHealthRows(rows, ' ', '').map(row => row.model), [
    'suno','gemini-nano-banana-3','flowmusic','gpt-6.3-astra','seed-audio-1.5','gemini-nano-banana-3',
  ]);
  assert.deepEqual(filterHealthRows(rows, '  nano banana ', 'platform'), [platform]);
  assert.deepEqual(filterHealthRows(rows, 'GEMINI-', 'custom'), [own]);
  assert.equal(rows[0], own);
  assert.equal(healthModelName('legacy-id'), 'legacy-id');
  assert.equal(healthRate(platform.success_rate), '80%');
  assert.equal(healthRate(null), '—');
  assert.equal(healthRate(0), '0%');
  assert.equal(healthDuration(null), '—');
  assert.equal(healthDuration(472), '472 毫秒');
  assert.equal(healthDuration(2250), '2.25 秒');
  assert.equal(healthDuration(128000), '2 分 8 秒');
});

test('collapse only successive identical status changes for a model, retaining recovery and relapse', () => {
  const change = (minute, status, model='test') => ({status,model,at:'2026-12-17T08:0'+minute+':00Z'});
  const changes = [change(1,'down'), change(2,'unstable','other'), change(3,'down'), change(4,'healthy'), change(5,'down')];
  assert.deepEqual(healthChanges(changes), [changes[4],changes[3],changes[2],changes[1]]);
});

test('one authenticated GET on entry, stale range and disposed admin requests cannot change the view', async () => {
  const requests = [];
  const store = createHealthStore(admin, assert.fail, (url, options) =>
    new Promise(resolve => requests.push({url,options,resolve})));
  assert.equal(requests.length, 0);
  const expired = store.start();
  const latest = store.load(168);
  await store.load(7);
  assert.deepEqual(requests.map(r => r.url), ['/api/admin/model-health?hours=24', '/api/admin/model-health?hours=168']);
  assert.equal(requests[0].options.signal.aborted, true);
  assert.equal(requests[1].options.credentials, 'include');
  assert.equal(requests[1].options.cache, 'no-store');
  assert.equal(requests[1].options.headers, admin);
  requests[1].resolve(ok({rows:[platform]}));
  await latest;
  requests[0].resolve(ok({rows:[]}));
  await expired;
  const {report, hours} = store.getSnapshot();
  assert.equal(report.rows[0].success_rate, 80);
  assert.equal(hours, 168);
  const pending = store.load(6);
  store.dispose();
  assert.equal(requests[2].options.signal.aborted, true);
  requests[2].resolve(ok({rows:[own]}));
  await pending;
  assert.equal(store.getSnapshot().report, null);
});

test('one pause POST and refresh, no manual operation on custom services, old rows or retired models', async () => {
  const requests = [], updates = [];
  let current = {...platform};
  const retired = {...platform, model:'retired-id', can_pause:false};
  const store = createHealthStore(admin, (...args) => updates.push(args), async (url, options) => {
    requests.push([url, options]);
    if (!options.method) return ok({rows:[current, own, retired]});
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload, {model:platform.model, paused:!current.paused});
    current = {...current, ...payload};
    return ok({...payload,status:'unstable'});
  });
  await store.start();
  await store.toggle(own);
  await store.toggle(retired);
  const first = current;
  await Promise.all([store.toggle(current),store.toggle(current),store.load(6)]);
  await store.toggle(first);
  assert.equal(current.paused, true);
  assert.equal(store.getSnapshot().hours, 24);
  assert.equal(requests.length, 3);
  assert.equal(requests[1][0], '/api/admin/model-health');
  assert.equal(requests[1][1].headers.Authorization, admin.Authorization);
  await store.toggle(current);
  assert.equal(current.paused, false);
  assert.equal(requests.filter(([,options]) => options.method === 'POST').length, 2);
  assert.deepEqual(updates, [[platform.model,'paused'],[platform.model,'normal']]);
});

test('an unconfirmed write requires a fresh read and never exposes server errors or broadcasts a pause', async () => {
  let attempts = 0;
  const publications = [];
  const store = createHealthStore(admin, (...args) => publications.push(args), async () => {
    attempts++;
    if (attempts === 1) return ok({rows:[platform]});
    if (attempts === 2) return ok({model:'different', paused:true});
    throw new Error('untrusted response');
  });
  await store.start();
  await store.toggle(platform);
  await store.toggle(platform);
  assert.equal(attempts, 2);
  assert.equal(publications.length, 0);
  assert.equal(store.getSnapshot().report, null);
  assert.match(store.getSnapshot().error, /刷新核对/);
  await store.load();
  assert.match(store.getSnapshot().error, /无法读取/);
  assert.doesNotMatch(store.getSnapshot().error, /untrusted/);
});
