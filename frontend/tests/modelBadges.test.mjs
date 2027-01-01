import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {BADGE_LABELS, visibleModelBadge, DEFAULT_MODEL_BADGES, parseModelBadges, publishModelBadges, refreshModelBadges, useModelBadges} from '../src/lib/modelBadges.js';
import {MODEL_BADGE_GROUPS,MODEL_BADGE_OPTIONS} from '../src/lib/modelBadgeCatalog.js';
import {MUSIC_MODELS,VIDEO_MODELS} from '../src/lib/studioCatalog.js';

function currentSnapshot() {
  let snapshot;
  function Probe() { snapshot = useModelBadges(); return null; }
  renderToStaticMarkup(React.createElement(Probe));
  return snapshot;
}

test('default badges mark the configured hot and new models', () => {
  assert.deepEqual(Object.entries(DEFAULT_MODEL_BADGES).filter(([,v]) => v === 'hot').map(([id]) => id), ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'seedance-2-5-flash']);
  assert.deepEqual(Object.entries(DEFAULT_MODEL_BADGES).filter(([,v]) => v === 'new').map(([id]) => id), ['gemini-nano-banana-3', 'seedream-5-5', 'seedream-5-0-pro', 'seedream-5-0-flash','midjourney-v9','seedance-2-6','seedance-2-6-flash','muse-video-2-ext','kling-v4.5-preview','happywan-prime','happywan','doubao-seed-tts-3.0','seed-audio-1.5','claude-opus-5-6']);
});
test('legacy cache shows only V9 as new and respects subsequent administrator changes', () => {
  const old = {'midjourney-v8.2':'new', 'midjourney-niji-8':'new'};
  const {badges} = parseModelBadges({revision:1,badges:old});
  assert.deepEqual(['midjourney-v9',...Object.keys(old)].map(id=>badges[id]), ['new','','']);
  const manual = {...old, 'midjourney-v9':''};
  const next = parseModelBadges({revision:2,badges:manual});
  for(const [id,value] of Object.entries(manual)) assert.equal(next.badges[id],value);
});
test('parser permits explicit removal, fills newly added models, and strips private fields', () => {
  const result = parseModelBadges({revision: 2, badges: {'seedream-5-0-pro': ''}, updated_by: 'private'});
  assert.equal(result.badges['seedream-5-0-pro'], '');
  assert.equal(result.badges['gemini-nano-banana-3'], 'new');
  assert.equal(result.badges['seedance-2-6'], 'new');
  assert.equal(result.badges['seedance-2-6-flash'], 'new');
  assert.equal(parseModelBadges({revision: 3, badges: {'seedance-2-6-flash': ''}}).badges['seedance-2-6-flash'], '');
  assert.equal(parseModelBadges({revision: 3, badges: {'seedance-2-6': ''}}).badges['seedance-2-6'], '');
  assert.equal(result.badges['seedream-5-0-lite'], undefined);
  assert.deepEqual(Object.keys(result), ['revision', 'badges', 'order']);
});

test('active image, music, video, audio and text models have unique editable badge slots',()=>{
  assert.deepEqual(MODEL_BADGE_GROUPS.map(group=>[group.value,group.options.length]),[['image',14],['music',2],['video',16],['audio',2],['text',4]]);
  assert.equal(new Set(MODEL_BADGE_OPTIONS.map(option=>option.value)).size,38);
  for (const model of ['gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash']) assert.equal(DEFAULT_MODEL_BADGES[model],'');
  const models=[...MUSIC_MODELS,...VIDEO_MODELS.filter(model=>model.available)];
  for(const model of models)assert.equal(DEFAULT_MODEL_BADGES[model.id],model.id==='seedance-2-5-flash'?'hot':model.id==='seedance-2-6'||model.id==='seedance-2-6-flash'||model.id==='muse-video-2-ext'||model.id==='kling-v4.5-preview'||model.id.startsWith('happywan')?'new':'');
  const result=parseModelBadges({revision:5,badges:{'suno':'hot','flowmusic':'new','seedance-2.5':'hot','MiniMax-H3-Max':'new','seedream-5-0-pro':''}});
  assert.equal(result.badges.suno,'hot');assert.equal(result.badges.flowmusic,'new');
  assert.equal(result.badges['seedance-2.5'],'hot');assert.equal(result.badges['MiniMax-H3-Max'],'new');
  assert.equal(result.badges['seedream-5-0-pro'],'');assert.equal(result.badges['gpt-image-2.6-flare'],'hot');
  assert.throws(()=>parseModelBadges({revision:5,badges:{suno:'<script>'}}));
});
test('manual status labels are visible only on platform and in the editor preview', () => {
  const labels = {healthy:'正常',down:'服务异常',unavailable:'暂不可用'};
  assert.deepEqual(BADGE_LABELS, {'':'无', new:'NEW', hot:'HOT', ...labels});
  for (const [tag,label] of Object.entries(labels)) {
    const result = parseModelBadges({revision:1,badges:{'gpt-6.3-astra':tag}});
    assert.equal(BADGE_LABELS[tag],label);
    assert.equal(visibleModelBadge(result.badges['gpt-6.3-astra']),tag);
    assert.equal(visibleModelBadge(tag,'preview'),tag);
    assert.equal(visibleModelBadge(tag,'own_key'),'');
  }
  for (const tag of ['hot','new']) assert.equal(visibleModelBadge(tag,'own_key'),tag);
  assert.equal(visibleModelBadge('paused'),'');
  assert.throws(() => parseModelBadges({revision:1,badges:{suno:'paused'}}));
});
test('retired manual labels read as explicitly blank without hiding other tags', () => {
  const data = {revision:3, badges:{'gpt-image-2.6-flare':'unstable','seedream-5-5':'insufficient',suno:'down','gpt-6.2-sol':'hot'}};
  assert.deepEqual(parseModelBadges(data).badges, {
    ...DEFAULT_MODEL_BADGES,'gpt-image-2.6-flare':'','seedream-5-5':'',suno:'down','gpt-6.2-sol':'hot',
  });
  assert.equal(visibleModelBadge('unstable'),'');
  assert.equal(visibleModelBadge('insufficient','preview'),'');
});
test('only fixed badge values and valid revisions are accepted', () => {
  for (const data of [{revision: -1, badges: {}}, {revision: 1.2, badges: {}}, {revision: 1, badges: []}, {revision: 1, badges: 'bad'}, {revision: 1, badges: {'seedream-5-0-pro': '<script>'}}]) assert.throws(() => parseModelBadges(data));
  for (const value of [null, ['new'], true, 1]) assert.throws(() => parseModelBadges({revision: 1, badges: {'seedream-5-0-pro': value}}));
});
test('public refresh is credential free, single flight, and failure leaves the store intact', async () => {
  const original = global.fetch;
  let calls = 0;
  global.fetch = async (url, options) => { calls++; assert.equal(url, '/api/model-badges'); assert.equal(options.credentials, 'omit'); return {ok: true, json: async () => ({revision: 3, badges: DEFAULT_MODEL_BADGES})}; };
  try {
    await Promise.all([refreshModelBadges(), refreshModelBadges()]);
    assert.equal(calls, 1);
    publishModelBadges({revision: 4, badges: {...DEFAULT_MODEL_BADGES, 'seedream-5-0-pro': ''}});
    publishModelBadges({revision: 3, badges: DEFAULT_MODEL_BADGES});
    assert.equal(currentSnapshot().revision, 4);
    assert.equal(currentSnapshot().badges['seedream-5-0-pro'], '');
    global.fetch = async () => { throw new Error('offline'); };
    await assert.rejects(refreshModelBadges(), /offline/);
    assert.equal(currentSnapshot().badges['seedream-5-0-pro'], '');
  } finally { global.fetch = original; }
});
