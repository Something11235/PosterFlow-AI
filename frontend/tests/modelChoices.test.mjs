import {test} from 'node:test';
import assert from 'node:assert/strict';
import {modelMatches, readModelChoices, recordModelUse, toggleModelStar} from '../src/lib/modelChoices.js';

const a = 'gemini-nano-banana-3', b = 'gpt-image-2.6-flare';
const storage = () => {
  const values = new Map();
  return {getItem:key => values.get(key), setItem:(key,value) => values.set(key,value), values};
};

test('model selection and favorites are independent, per account and per billing mode', () => {
  const data = storage();
  toggleModelStar('amy','platform',a,data);
  for (const id of [b,a,b,b]) recordModelUse('amy','platform',id,data);
  assert.deepEqual(readModelChoices('amy','platform',data), {stars:[a],recent:[b,a]});
  for (const [user,mode] of [['guest','platform'],['bob','platform'],['amy','own_key']]) {
    assert.deepEqual(readModelChoices(user,mode,data), {stars:[],recent:[]});
  }
  toggleModelStar('amy','platform',a,data);
  assert.deepEqual(readModelChoices('amy','platform',data), {stars:[],recent:[b,a]});
});

test('private model identifiers, admin previews and corrupted preferences never propagate', () => {
  const data = storage();
  toggleModelStar('amy','preview',a,data);
  recordModelUse('amy','own_key','private-model',data);
  assert.equal(data.values.size,0);
  data.getItem = () => JSON.stringify({stars:[null,a,a,'private-model'],recent:42});
  assert.deepEqual(readModelChoices('amy','platform',data), {stars:[a],recent:[]});
  data.getItem = () => '{bad';
  data.setItem = () => {throw new Error('not available')};
  assert.equal(toggleModelStar('amy','platform',a,data),null);
  assert.doesNotThrow(() => recordModelUse('amy','platform',a,data));
});

test('menu filters in original order or recent order, searches names, aliases and model IDs only', () => {
  const options = [{value:b,label:'GPT Image 2.6 Flare'}, {value:a,label:'Nano Banana 3',capability:'分层 SVG',description:'4K 图生图'}];
  const prefs = {stars:[b],recent:['suno',a,b]};
  const ids = (q,scope='all') => modelMatches(options,scope,q,prefs).map(item=>item.value);
  assert.deepEqual(ids(''),[b,a]);
  assert.deepEqual(ids('', 'recent'),[a,b]);
  assert.deepEqual(ids('香蕉 ３'),[a]);
  assert.deepEqual(ids('SVG'),[]);
  assert.deepEqual(ids('gemini nano'),[a]);
  assert.deepEqual(ids('Gpt-IMAGE2.6'),[b]);
  assert.deepEqual(ids('图生图'),[]);
  assert.deepEqual(ids('','stars'),[b]);
  assert.deepEqual(ids(''),[b,a]);
});
