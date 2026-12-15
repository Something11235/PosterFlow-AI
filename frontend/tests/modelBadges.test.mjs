import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {DEFAULT_MODEL_BADGES, parseModelBadges, publishModelBadges, refreshModelBadges, useModelBadges} from '../src/lib/modelBadges.js';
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
  assert.deepEqual(Object.entries(DEFAULT_MODEL_BADGES).filter(([,v]) => v === 'new').map(([id]) => id), ['gemini-nano-banana-3', 'seedream-5-5', 'seedream-5-0-pro', 'seedream-5-0-flash','kling-v4.5-preview','happywan-prime','happywan','seed-audio-1.5']);
});
test('parser permits explicit removal, fills newly added models, and strips private fields', () => {
  const result = parseModelBadges({revision: 2, badges: {'seedream-5-0-pro': ''}, updated_by: 'private'});
  assert.equal(result.badges['seedream-5-0-pro'], '');
  assert.equal(result.badges['gemini-nano-banana-3'], 'new');
  assert.equal(result.badges['seedream-5-0-lite'], undefined);
  assert.deepEqual(Object.keys(result), ['revision', 'badges']);
});

test('active image, music, video and audio models have unique editable badge slots',()=>{
  assert.deepEqual(MODEL_BADGE_GROUPS.map(group=>[group.value,group.options.length]),[['image',11],['music',2],['video',13],['audio',1]]);
  assert.equal(new Set(MODEL_BADGE_OPTIONS.map(option=>option.value)).size,27);
  const models=[...MUSIC_MODELS,...VIDEO_MODELS.filter(model=>model.available)];
  for(const model of models)assert.equal(DEFAULT_MODEL_BADGES[model.id],model.id==='seedance-2-5-flash'?'hot':model.id==='kling-v4.5-preview'||model.id.startsWith('happywan')?'new':'');
  const result=parseModelBadges({revision:5,badges:{'suno':'hot','flowmusic':'new','seedance-2.5':'hot','MiniMax-H3-Max':'new','seedream-5-0-pro':''}});
  assert.equal(result.badges.suno,'hot');assert.equal(result.badges.flowmusic,'new');
  assert.equal(result.badges['seedance-2.5'],'hot');assert.equal(result.badges['MiniMax-H3-Max'],'new');
  assert.equal(result.badges['seedream-5-0-pro'],'');assert.equal(result.badges['gpt-image-2.6-flare'],'hot');
  assert.throws(()=>parseModelBadges({revision:5,badges:{suno:'<script>'}}));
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
