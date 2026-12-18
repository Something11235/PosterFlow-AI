import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const [startup, retryButton] = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), match => match[1]);

function boot(storage = new Map()) {
  const dataset = {}, timers = new Map(), listeners = new Map();
  let reloads = 0;
  const events = {
    addEventListener(name, fn) { listeners.set(name,fn); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const context = {
    window: events,
    document: { documentElement: {dataset}, getElementById: () => events },
    sessionStorage: {getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k)},
    location: {reload() { reloads++; }},
    setTimeout(fn, delay) { timers.set(delay,fn); return delay; },
    clearTimeout(id) { timers.delete(id); },
  };
  runInNewContext(startup, context);
  runInNewContext(retryButton, context);
  return {
    status: () => dataset.boot,
    reloads: () => reloads,
    fire: (name, target) => listeners.get(name)?.({target}),
    tick: ms => timers.get(ms)?.(),
  };
}
const entry = {tagName:'SCRIPT',type:'module',src:'/assets/main.js'};

test('the mounted workspace cancels startup timers and ignores later script or API errors', () => {
  const page = boot();
  assert.equal(page.status(), undefined);
  page.fire('error', {tagName:'IMG'});
  page.fire('error', {tagName:'SCRIPT',src:'/analytics.js'});
  page.fire('posterflow:mounted');
  page.tick(850);
  page.fire('error', entry);
  page.tick(16000);
  assert.equal(page.status(), undefined);
  assert.equal(page.reloads(), 0);
});

test('entry failures retry only once, manual reload works, and successful mounting resets the budget', () => {
  const storage = new Map();
  const first = boot(storage);
  first.fire('error', entry);
  first.fire('error', entry);
  assert.equal(first.reloads(), 1);
  const second = boot(storage);
  second.fire('error', entry);
  assert.equal(second.reloads(), 0);
  assert.equal(second.status(), 'failed');
  second.fire('click');
  assert.equal(second.reloads(), 1);
  boot(storage).fire('posterflow:mounted');
  assert.equal(storage.size, 0);
});

test('a hung request still offers manual recovery and allows late completion', () => {
  const page = boot();
  page.tick(850);
  assert.equal(page.status(), 'loading');
  page.tick(16000);
  assert.equal(page.status(), 'failed');
  page.fire('posterflow:mounted');
  assert.equal(page.status(), undefined);
  assert.equal(page.reloads(), 0);
});

test('blocked storage never causes an automatic reload loop', () => {
  const page = boot({get(){throw new Error('storage blocked');}});
  page.fire('error',entry);
  assert.equal(page.status(),'failed');
  assert.equal(page.reloads(),0);
});
