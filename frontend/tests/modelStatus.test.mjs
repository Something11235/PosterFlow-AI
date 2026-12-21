import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {acceptPauseResponse, checkModelBadges, MODEL_WARNINGS, pausedModelMessage, publishModelBadges, publishModelStatus, refreshModelBadges, useModelBadges, usePlatformStatus} from '../src/lib/modelBadges.js';
import {canvasGenerationQuote, canvasModelOptions, submitCanvasGeneration, queryCanvasGeneration} from '../src/lib/creationCanvasGeneration.js';
import {isPptPreflightError, requestPpt} from '../src/lib/pptProject.js';

function snapshot(model = 'seedream-5-5') {
  let result;
  function Probe() {
    result = {...useModelBadges(), platform:usePlatformStatus(model), custom:usePlatformStatus(model, 'own_key')};
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  return result;
}

test('one public read accepts only explicit pauses, ignoring old automated labels and private fields', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => Response.json({
    revision:1, badges:{}, health:{
      'seedream-5-5':'unstable', 'gpt-6.3-astra':'paused', 'flowmusic':'insufficient',
      'suno':{state:'paused',calls:27}, 'unexpected-model':'paused', 'seed-audio-1.5':'paused',
    }, calls:127, sampleUser:'private',
  }));
  await Promise.all(Array.from({length:20}, () => refreshModelBadges()));
  assert.equal(fetch.mock.callCount(),1);
  assert.deepEqual(snapshot().health, {'gpt-6.3-astra':'paused', 'seed-audio-1.5':'paused'});
  assert.equal(snapshot().platform,undefined);
  assert.equal(snapshot().custom,undefined);
  assert.equal(snapshot('gpt-6.3-astra').platform,'paused');
  assert.equal(snapshot('gpt-6.3-astra').custom,undefined);
  assert.equal(pausedModelMessage('seedream-5-5'),'');
  assert.equal(JSON.stringify(snapshot()).includes('private'),false);
  publishModelBadges({revision:2,badges:{'seedream-5-5':'hot'}});
  publishModelStatus('seedream-5-5','unstable');
  assert.equal(snapshot().platform,undefined);
  publishModelStatus('seedream-5-5','paused');
  assert.equal(snapshot().platform,'paused');
  assert.equal(snapshot().badges['seedream-5-5'],'hot');
  publishModelStatus('seedream-5-5','normal');
  assert.equal(snapshot().platform,undefined);
  assert.equal(snapshot().badges['seedream-5-5'],'hot');
});

test('a pause or resume wins over late responses, failure clears stale health only', async t => {
  let done;
  t.mock.method(globalThis,'fetch',() => new Promise(resolve => { done = resolve; }));
  const model = 'seedream-5-5';
  const first = refreshModelBadges();
  publishModelStatus(model,'paused');
  done(Response.json({revision:3,badges:{},health:{suno:"unstable"}}));
  await first;
  assert.equal(snapshot("suno").platform,undefined);
  assert.equal(snapshot().platform,'paused');
  const second = refreshModelBadges();
  publishModelStatus(model,'normal');
  done(Response.json({revision:3,badges:{},health:{[model]:'paused'}}));
  await second;
  assert.equal(snapshot().platform,undefined);
  publishModelStatus(model,'paused');
  const failed = refreshModelBadges();
  done(new Response(null,{status:503}));
  await assert.rejects(failed);
  assert.equal(snapshot().platform,undefined);
  assert.equal(snapshot().badges[model],'new');
});

test('platform rejection invalidates a stale page and rechecks on demand after cooldown', async t => {
  const model = 'gpt-image-2.6-flare';
  const error = {code:'MODEL_PAUSED',status:423};
  const before = globalThis.document;
  globalThis.document = {visibilityState:'visible'};
  t.after(() => {
    if (before === undefined) delete globalThis.document;
    else globalThis.document = before;
  });
  let now = Date.now();
  t.mock.method(Date,'now',() => now);
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push(options);
    return Response.json({revision:3,badges:{},health:{}});
  });
  await refreshModelBadges();
  acceptPauseResponse(model,'own_key',error);
  acceptPauseResponse(model,'platform',{code:'NETWORK_ERROR'});
  assert.equal(pausedModelMessage(model),'');
  acceptPauseResponse(model,'platform',error);
  assert.equal(pausedModelMessage(model),MODEL_WARNINGS.paused.detail);
  now += 29000;
  checkModelBadges();
  assert.equal(calls.length,1);
  now += 1000;
  checkModelBadges();
  checkModelBadges();
  assert.equal(calls.length,2);
  assert.equal(calls[1].cache,'no-cache');
  await refreshModelBadges();
  assert.equal(pausedModelMessage(model),'');
  now += 299000;
  checkModelBadges();
  assert.equal(calls.length,2);
});

test('a new tab revalidates stale HTTP cache once after a local admin change without storing details', async t => {
  const before = globalThis.window;
  const values = new Map();
  globalThis.window = {localStorage:{
    setItem:(key,value)=>values.set(key,value), getItem:key=>values.get(key), removeItem:key=>values.delete(key)
  }};
  t.after(() => {
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  });
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push(options);
    return Response.json({revision:3,badges:{},health:{}});
  });
  publishModelStatus('gemini-nano-banana-3','normal');
  assert.equal(values.size,1);
  assert.match([...values.values()][0],/^\d+$/);
  await refreshModelBadges();
  assert.equal(calls[0].cache,'no-cache');
  assert.equal(values.size,0);
  await refreshModelBadges();
  assert.equal(calls[1].cache,undefined);
});

test('saving manual labels broadcasts only the public values and does not change pauses', t => {
  const before = globalThis.window;
  const sent = [];
  let channel;
  globalThis.window = {BroadcastChannel: class {
    constructor() { channel = this; }
    postMessage(data) { sent.push(data); }
  }};
  t.after(() => {
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  });
  publishModelBadges({revision:4,badges:{suno:'healthy'},updated_by:'private'}, {broadcast:true});
  assert.equal(sent.length,1);
  assert.deepEqual(Object.keys(sent[0]),['type','revision','badges','order']);
  assert.equal(sent[0].badges.suno,'healthy');
  channel.onmessage({data:{type:'badges',revision:5,badges:{suno:'down'}}});
  channel.onmessage({data:sent[0]});
  assert.equal(sent.length,1);
  assert.equal(snapshot().badges.suno,'down');
  assert.equal(pausedModelMessage('suno'),'');
});

test('a pause between PPT pages prevents another POST while an existing request stays recoverable', async t => {
  const model = 'gpt-6.3-astra';
  const requests = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    requests.push(options.method);
    return Response.json({status:'succeeded'});
  });
  publishModelStatus(model,'paused');
  await assert.rejects(requestPpt('page',{}, {model}), isPptPreflightError);
  assert.equal((await requestPpt('requests/existing',{})).status,'succeeded');
  assert.deepEqual(requests,['GET']);
  publishModelStatus(model,'normal');
  await requestPpt('page',{}, {model});
  assert.deepEqual(requests,['GET','POST']);
});

test('paused platform models block fresh canvas tasks, preserve recovery and allow own services', async t => {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,init) => {
    calls.push([url,init.method]);
    return Response.json({job:{status:'processing'}});
  });
  const model = 'seedance-2.5';
  const input = {kind:'video', model, prompt:'原内容', requestId:'a125d1f0-7c10-4031-a25a-a0a52dd453f7', context:{authenticated:true}};
  publishModelStatus(model,'paused');
  assert.throws(() => canvasGenerationQuote(input),/暂时无法使用/);
  assert.deepEqual(await submitCanvasGeneration(input), {status:'failed',message:MODEL_WARNINGS.paused.detail});
  assert.equal(calls.length,0);
  assert.equal(input.prompt,'原内容');
  assert.equal(pausedModelMessage(model,'own_key'),'');
  const queried = await queryCanvasGeneration(input);
  assert.equal(queried.status,'pending');
  assert.equal(calls.length,1);
  assert.notEqual(calls[0][1],'POST');
  const own = {...input, context:{authenticated:true,videoConnection:{mode:'own_key',key:'fixture'}}};
  assert.equal(canvasGenerationQuote(own),0);
  assert.equal((await submitCanvasGeneration(own)).status,'pending');
  assert.equal(calls.length,2);
  publishModelStatus(model,'normal');
  publishModelBadges({revision:6,badges:{[model]:'unavailable'}});
  const modelBadges = snapshot().badges;
  assert.equal(canvasModelOptions('video',{modelBadges}).find(item => item.value === model).badge,'unavailable');
  assert.equal(canvasModelOptions('video',{...own.context,modelBadges}).find(item => item.value === model).badge,undefined);
  assert.equal(pausedModelMessage(model),'');
  assert.equal((await submitCanvasGeneration(input)).status,'pending');
  assert.equal(calls.length,3);
  assert.equal(isPptPreflightError({code:'MODEL_PAUSED',status:423}),true);
  publishModelStatus(model,'normal');
});
