import test from 'node:test';
import assert from 'node:assert/strict';
import { voiceFavoriteKey, readVoiceFavorites, setVoiceFavorite, accountVoiceFavorites } from '../src/lib/seedVoiceFavorites.js';

function browser(t) {
  const rows = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = {
    getItem: key => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, value),
    removeItem: key => rows.delete(key),
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  });
  return storage;
}

test('voice favorites persist only IDs and stay separate across users and guests', t => {
  const storage = browser(t);
  setVoiceFavorite('a', 'voice-1', true);
  setVoiceFavorite('b', 'voice-2', true);
  setVoiceFavorite(undefined, 'voice-3', true);
  assert.equal(storage.getItem(voiceFavoriteKey('a')), '["voice-1"]');
  assert.deepEqual([...readVoiceFavorites('b')], ['voice-2']);
  assert.deepEqual([...readVoiceFavorites('guest')], ['voice-3']);
  setVoiceFavorite('a', 'voice-1', false);
  assert.equal(storage.getItem(voiceFavoriteKey('a')), null);
  assert.deepEqual([...readVoiceFavorites('b')], ['voice-2']);
});

test('independent pickers merge changes by ID even for identically named voices', t => {
  browser(t);
  setVoiceFavorite('a', 'first', true);
  setVoiceFavorite('a', 'second', true);
  assert.deepEqual([...setVoiceFavorite('a', 'first', true)], ['first', 'second']);
  assert.deepEqual([...setVoiceFavorite('a', 'first', false)], ['second']);
  assert.deepEqual([...setVoiceFavorite('a', 'first', false)], ['second']);
});

test('invalid browser data is ignored, and failed writes do not indicate success', t => {
  const storage = browser(t);
  for (const raw of ['{', '{}', 'null', '["", null, 0]']) {
    storage.setItem(voiceFavoriteKey('a'), raw);
    assert.equal(readVoiceFavorites('a').size, 0);
  }
  storage.setItem(voiceFavoriteKey('a'), '["a","b","b",3,null]');
  assert.deepEqual([...readVoiceFavorites('a')], ['a', 'b']);
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.throws(() => setVoiceFavorite('a', 'c', true), /QuotaExceededError/);
  assert.deepEqual([...readVoiceFavorites('a')], ['a', 'b']);
});

const voices = ['first', 'second', 'third'].map(id => ({ id, name: '同名' }));
const headers = { Authorization: 'Bearer user-scope-only', 'X-Music-Api-Key': 'private', 'X-Music-Endpoint': 'unset' };
const response = voice_ids => Response.json({ success: true, voice_ids });

test('account migration merges valid IDs once without importing guest voices or restoring remote deletes', async t => {
  const storage = browser(t);
  setVoiceFavorite('guest', 'third', true);
  setVoiceFavorite('me', 'first', true);
  setVoiceFavorite('me', 'retired', true);
  assert.equal(accountVoiceFavorites('guest', voices), null);
  assert.equal(accountVoiceFavorites('me', []), null);
  const me = accountVoiceFavorites('me', voices);
  assert.deepEqual([...me.read()], ['first']);
  assert.equal(me.hasEdits(), true);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, {method, headers, body}) => {
    assert.equal(url, '/api/seed-audio/voice-favorites');
    assert.equal(headers.get('Authorization'), 'Bearer user-scope-only');
    assert.equal(headers.has('X-Music-Api-Key'), false);
    assert.equal(headers.has('X-Music-Endpoint'), false);
    calls.push([method, body ? JSON.parse(body) : null]);
    return response(calls.length === 1 ? ['second', 'first'] : ['second']);
  });
  await me.sync(headers);
  assert.deepEqual([...me.read()], ['second', 'first']);
  assert.equal(storage.getItem(voiceFavoriteKey('me')), null);
  assert.equal(me.hasEdits(), false);
  assert.doesNotMatch(storage.getItem(me.key), /private|user-scope-only|retired|同名/);
  const next = accountVoiceFavorites('me', voices);
  await next.sync(headers);
  assert.deepEqual([...me.read()], ['second']);
  assert.deepEqual(calls, [['POST', {add: ['first'], remove: []}], ['GET', null]]);
  assert.deepEqual([...readVoiceFavorites('guest')], ['third']);
});

test('in-flight reads and rapid changes cannot undo newer intent or overwrite other devices', async t => {
  browser(t);
  const me = accountVoiceFavorites('a', voices);
  const canvas = accountVoiceFavorites('a', voices);
  const calls = [];
  let releaseRead, releaseSave;
  const firstSave = new Promise(resolve => {
    t.mock.method(globalThis, 'fetch', (_url, {body}) => {
      calls.push(body && JSON.parse(body));
      if (!body) return new Promise(done => {releaseRead = done;});
      if (calls.length === 2) return new Promise(done => {releaseSave = done; resolve();});
      return response(['second', 'third']);
    });
  });
  const read = me.sync(headers);
  me.change('first', true);
  assert.equal(canvas.sync(headers), read);
  releaseRead(response(['second']));
  await firstSave;
  assert.deepEqual([...canvas.read()], ['second','first']);
  canvas.change('first', false);
  canvas.change('third', true);
  releaseSave(response(['first','second']));
  await read;
  assert.deepEqual(calls, [undefined, {add:['first'], remove:[]}, {add:['third'], remove:['first']}]);
  assert.deepEqual([...me.read()], ['second', 'third']);
  assert.equal(me.hasEdits(), false);
});

test('offline account edits survive reload, stay scoped, and require a logged-in request to resume', async t => {
  browser(t);
  const a = accountVoiceFavorites('a', voices);
  const b = accountVoiceFavorites('b', voices);
  a.change('first', true);
  a.change('second', false);
  assert.throws(() => a.change('invalid', true));
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_url, {body}) => {
    requests++;
    if (requests === 1) throw new Error('offline');
    if (requests === 2) return Response.json({success: true});
    assert.deepEqual(JSON.parse(body), {add:['first'], remove:['second']});
    return response(['first','third']);
  });
  await assert.rejects(a.sync({}), /登录/);
  assert.equal(requests, 0);
  await assert.rejects(a.sync(headers), /offline/);
  assert.deepEqual([...b.read()], []);
  assert.equal(b.hasEdits(), false);
  const restored = accountVoiceFavorites('a', voices);
  assert.deepEqual([...restored.read()], ['first']);
  await assert.rejects(restored.sync(headers), /无效/);
  assert.equal(restored.hasEdits(), true);
  await restored.sync(headers);
  assert.deepEqual([...restored.read()], ['first','third']);
  assert.equal(restored.hasEdits(), false);
});

test('blocked local writes do not prevent account sync', async t => {
  const storage = browser(t);
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  const me = accountVoiceFavorites('quota', voices);
  me.change('second', true);
  t.mock.method(globalThis, 'fetch', async (_url, {body}) => {
    assert.deepEqual(JSON.parse(body), {add:['second'], remove:[]});
    return response(['first','second']);
  });
  await me.sync(headers);
  assert.deepEqual([...me.read()], ['first','second']);
  assert.equal(me.hasEdits(), false);
});
