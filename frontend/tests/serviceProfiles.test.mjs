import test from 'node:test';
import assert from 'node:assert/strict';
import { musicFromProfile } from '../src/lib/music.js';
import { tavernSettings, tavernServiceProfile } from '../src/lib/tavernModels.js';

// Import fresh module state like a page reload. Keep the same simulated device and tab storage.
let instance = 0;
const reload = () => import('../src/lib/serviceProfiles.js?page=' + (++instance));
function browser(t) {
  function storage() {
    const data = new Map();
    return { data, getItem:k => data.get(k) ?? null, setItem:(k,v) => data.set(k,v), removeItem:k => data.delete(k) };
  }
  let deviceKey;
  const store = {
    get() {
      const request = {result:deviceKey};
      queueMicrotask(() => request.onsuccess());
      return request;
    },
    add(key) {
      assert.equal(key.extractable, false);
      deviceKey = structuredClone(key);
    },
  };
  const indexedDB = {open() {
    const request = {result:{
      transaction() {
        const tx = {objectStore:() => store};
        setImmediate(() => tx.oncomplete());
        return tx;
      },
      close() {},
    }};
    queueMicrotask(() => request.onsuccess());
    return request;
  }};
  const globals = {window:new EventTarget(), localStorage:storage(), sessionStorage:storage(), indexedDB};
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable:true});
    t.after(() => prior ? Object.defineProperty(globalThis, name, prior) : delete globalThis[name]);
  }
  return globals;
}
const config = {mode:'own_key', endpoint:'https://fixture.invalid/v1', model:'fixture-model', key:'test-only-secret', apiKey:'test-only-secret', prompt:'private prompt', authHeaders:{Authorization:'private token'}};

test('tavern platform settings preserve the separate relay model, temperature, key and output cap after reload', async t => {
  const {localStorage} = browser(t);
  const api = await reload();
  const prior = {...config, temperature:1.2, maxTokens:1024, remember:true};
  const model = 'gpt-6.2-sol';
  const next = tavernServiceProfile(tavernSettings(prior, model), { billingMode:'platform', maxTokens:380000, temperature:0.6 });
  await api.writeProfile('user', 'tavern', next);
  const restored = await reload();
  await restored.prepareProfiles('user');
  const profile = restored.readProfile('user','tavern');
  const settings = tavernSettings(profile, model);
  assert.equal(settings.model, model);
  assert.equal(settings.maxTokens,128000);
  assert.equal(settings.temperature,0.6);
  assert.equal(settings.ownModel,config.model);
  const own = tavernSettings({...profile,mode:'own_key'},model);
  assert.equal(own.model,config.model);
  assert.equal(own.apiKey,config.apiKey);
  assert.equal(own.maxTokens,1024);
  assert.equal(own.temperature,1.2);
  assert.equal(own.platformMaxTokens,380000);
  assert.equal(own.supportsTemperature,true);
  assert.doesNotMatch([...localStorage.data.values()].join(''), /fixture-model|test-only-secret/);
});

test('service modules are tab-only by default, scoped by identity and do not store creative inputs',async t => {
  const {sessionStorage, localStorage} = browser(t);
  const api = await reload();
  const areas = ['image','video','music','tavern','audio','chat','codeVideo'];
  for (const area of areas) await api.writeProfile('a',area,config);
  assert.equal(localStorage.data.size,0);
  assert.equal(sessionStorage.data.size,areas.length);
  const refreshed = await reload();
  for (const area of areas) {
    const value = refreshed.readProfile('a',area);
    assert.equal(value.apiKey || value.key,config.key);
    assert.equal(value.mode,'own_key');
    assert.equal(value.prompt,undefined);
    assert.equal(value.authHeaders,undefined);
    assert.equal(refreshed.readProfile('b',area).mode,'platform');
    assert.equal(refreshed.readProfile('guest',area).mode,'platform');
  }
  sessionStorage.data.clear();
  assert.equal((await reload()).readProfile('a','music').key,undefined);
});

test('a remembered code video key is encrypted and isolated from chat and regular video',async t=>{
  const {localStorage}=browser(t);
  const api=await reload();
  await api.writeProfile('user','codeVideo',{...config,remember:true});
  assert.equal(localStorage.data.size,1);
  assert(![...localStorage.data.values()][0].includes(config.apiKey));
  const restored=await reload();
  await restored.prepareProfiles('user');
  assert.equal(restored.readProfile('user','codeVideo').apiKey,config.apiKey);
  for(const area of ['chat','video'])assert.equal(restored.readProfile('user',area).mode,'platform');
});

test('image profiles remember the opt-in only for the same endpoint and model, never the text', async t => {
  browser(t);
  const api = await reload();
  for (const remember of [false, true]) {
    const owner = remember ? 'saved' : 'tab';
    await api.writeProfile(owner,'image',{...config,remember,supportsNegativePrompt:true,negative_prompt:'private text'});
    await api.patchProfile(owner,'image',{mode:'platform'});
    const restored = await reload();
    await restored.prepareProfiles(owner);
    const read = () => restored.readProfile(owner,'image');
    assert.equal(read().supportsNegativePrompt,true);
    assert.equal(read().negative_prompt,undefined);
    await restored.patchProfile(owner,'image',remember ? {endpoint:'https://other.example'} : {model:'other'});
    assert.equal(read().supportsNegativePrompt,false);
  }
});

test('switching back from a built-in model restores the custom ID and opt-in only for this owner', async t => {
  browser(t);
  for (const remember of [false, true]) {
    const api = await reload();
    const owner = remember ? 'saved' : 'tab';
    await api.writeProfile(owner,'image',{...config, remember, supportsNegativePrompt:true});
    await api.patchProfile(owner,'image',{model:'gpt-image-2.6-flare'});
    const restored = await reload();
    await restored.prepareProfiles(owner);
    const read = () => restored.readProfile(owner,'image');
    assert.equal(read().customModel,config.model);
    assert.equal(read().supportsNegativePrompt,false);
    assert.equal(restored.readProfile('another','image').customModel,undefined);
    await restored.patchProfile(owner,'image',{model:read().customModel});
    assert.equal(read().supportsNegativePrompt,true);
    await restored.patchProfile(owner,'image',{endpoint:config.endpoint + '/other'});
    assert.equal(read().supportsNegativePrompt,false);
    assert.equal(read().customModel,'');
    await restored.patchProfile(owner,'image',{endpoint:config.endpoint});
    assert.equal(read().supportsNegativePrompt,false);
    restored.clearProfile(owner,'image');
    assert.equal(read().customModel,undefined);
  }
});

test('remembered profiles encrypt credentials, bind to owner and service and restore the last billing mode',async t => {
  const {localStorage,sessionStorage} = browser(t);
  const api = await reload();
  await api.writeProfile('user','video',{...config,remember:true});
  await api.patchProfile('user','video',{mode:'platform'});
  assert.equal(sessionStorage.data.size,0);
  const [[id,raw]] = localStorage.data;
  assert.ok(!raw.includes(config.key) && !raw.includes(config.endpoint));
  localStorage.setItem(id.replace('.user.', '.other.'),raw);
  localStorage.setItem(id.replace('.video', '.music'),raw);
  const next = await reload();
  await next.prepareProfiles('user');
  await next.prepareProfiles('other');
  const restored = next.readProfile('user','video');
  assert.equal(restored.mode,'platform');
  assert.equal(restored.key,config.key);
  assert.equal(restored.remember,true);
  for (const failed of [next.readProfile('other','video'),next.readProfile('user','music')]) {
    assert.equal(failed.unreadable,true);
    assert.equal(failed.mode,'own_key');
    assert.equal(failed.key,undefined);
  }
  await next.patchProfile('user','video',{remember:false,mode:'own_key'});
  assert.equal(localStorage.getItem(id),null);
  assert.equal((await reload()).readProfile('user','video').key,config.key);
});

test('clearing wins over an in-flight save, and a stale tab cannot restore a deleted key',async t => {
  const {localStorage,sessionStorage} = browser(t);
  const api = await reload();
  const pending = api.writeProfile('a','image',{...config,remember:true});
  api.clearProfile('a','image');
  await pending;
  assert.equal(localStorage.data.size,0);
  await api.writeProfile('a','image',{...config,remember:true});
  localStorage.data.clear();
  await api.patchProfile('a','image',{model:'changed'});
  assert.equal(api.readProfile('a','image').apiKey,undefined);
  assert.equal(localStorage.data.size,0);
  assert.equal(sessionStorage.data.size,0);
});

test('blocked device key storage falls back to the current tab and reports the problem',async t => {
  const {localStorage,sessionStorage,indexedDB,window} = browser(t);
  indexedDB.open = () => { throw new Error('blocked'); };
  let warning;
  window.addEventListener('posterflow:service-warning', e => { warning=e.detail; });
  const api = await reload();
  await api.writeProfile('a','tavern',{...config,remember:true});
  assert.equal(warning.owner,'a');
  assert.equal(api.readProfile('a','tavern').remember,false);
  assert.equal(localStorage.data.size,0);
  assert.equal(sessionStorage.data.size,1);
  api.clearProfile('a','tavern');
  assert.equal(sessionStorage.data.size,0);
});

test('old account-scoped music session migrates locally, custom model preferences do not restore prompts',async t => {
  const {sessionStorage,localStorage} = browser(t);
  sessionStorage.setItem('posterflow.music.v1.a.mode','own_key');
  sessionStorage.setItem('posterflow.music.v1.a.key',config.key);
  const api = await reload();
  await api.prepareProfiles('a');
  assert.equal(api.readProfile('a','music').key,config.key);
  assert.equal(sessionStorage.getItem('posterflow.music.v1.a.key'),null);
  assert.equal(localStorage.data.size,0);
  const prefs = {...config,model:'custom',custom_model:'fixture-id',parameter_format:'flowmusic'};
  assert.equal(musicFromProfile(prefs).custom_model,'fixture-id');
  assert.equal(musicFromProfile(prefs).prompt,'');
  assert.equal(musicFromProfile({...prefs,mode:'platform'}).model,'suno');
});
