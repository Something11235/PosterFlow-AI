import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const [startup, retryButton] = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), match => match[1]);

function boot(storage = new Map(), preferences, search = "") {
  const meta = {};
  const dataset = {}, timers = new Map(), listeners = new Map();
  let reloads = 0;
  const events = {
    addEventListener(name, fn) { listeners.set(name,fn); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const context = {
    window: events,
    document: { documentElement: {dataset}, getElementById: () => events, querySelector: () => meta },
    localStorage: preferences && {getItem: key => preferences.get(key)},
    sessionStorage: {getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k)},
    URLSearchParams,
    location: {search, reload() { reloads++; }},
    setTimeout(fn, delay) { timers.set(delay,fn); return delay; },
    clearTimeout(id) { timers.delete(id); },
  };
  runInNewContext(startup, context);
  runInNewContext(retryButton, context);
  return {
    dataset,meta,
    status: () => dataset.boot,
    reloads: () => reloads,
    fire: (name, target) => listeners.get(name)?.({target, payload: target, detail: target}),
    tick: ms => timers.get(ms)?.(),
  };
}
test('first paint uses the same Aurora default and legacy theme choices as the workspace', () => {
  for(const [theme,old,backdrop,color] of [
    [null,null,'aurora','#0d1a35'],['dark',null,'original','#090d14'],['light','aurora','original','#f1f5fa'],
    ['aurora','original','aurora','#0d1a35'],[null,'original','original','#090d14'],['dark','aurora','aurora','#0d1a35'],
  ]){
    const page=boot(new Map(), new Map([['posterflow.theme.v1',theme],['posterflow.backdrop.v1',old]]));
    assert.equal(page.dataset.backdrop,backdrop);
    assert.equal(page.meta.content,color);
  }
  assert.equal(boot().dataset.backdrop,'aurora');
});

const entry = {tagName:'SCRIPT',type:'module',src:'/assets/main.js'};

test('a failing lazy workspace retries once across successful shell mounts and keeps a recovery UI', () => {
  const storage = new Map();
  for (const count of [1, 0]) {
    const page = boot(storage);
    const error = new Error('CSS preload failed');
    page.fire('posterflow:mounted');
    page.fire('vite:preloadError', error);
    assert.equal(page.reloads(), 0);
    page.fire('posterflow:render-failed', error);
    assert.equal(page.reloads(), count);
    assert.equal(page.status(), 'failed');
    page.fire('click');
    assert.equal(page.reloads(), count + 1);
  }
  const stable = boot(storage);
  stable.fire('posterflow:mounted');
  stable.tick(30000);
  assert.equal(storage.size, 0);
  assert.match(html, /id="root"><\/div>[\s\S]+id="pf-start"/);
});

test('late or unrelated errors give manual recovery without interrupting edits', () => {
  for (const action of ['input', 'pointerdown', 'keydown', 'popstate', 'stable', 'other']) {
    const page = boot();
    const error = new Error('Failed import');
    page.fire('posterflow:mounted');
    if (action === 'stable') page.tick(30000);
    else page.fire(action);
    page.fire('vite:preloadError', error);
    page.fire('posterflow:render-failed', action === 'other' ? new Error('Render') : error);
    assert.equal(page.reloads(), 0);
    assert.equal(page.status(), 'failed');
  }
});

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

test('only retry an untouched public stylesheet failure, never an auth callback', () => {
  const style = {tagName:'LINK', rel:'stylesheet', getAttribute: () => '/assets/main-12345678.css'};
  const page = boot(new Map(), undefined, '?area=image');
  page.fire('error', style);
  assert.equal(page.reloads(), 1);
  const edited = boot();
  edited.fire('keydown');
  edited.fire('error', style);
  assert.equal(edited.reloads(), 0);
  const callback = boot(new Map(), undefined, '?code=123');
  callback.fire('error', entry);
  assert.equal(callback.reloads(), 0);
});
