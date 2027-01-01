import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_BADGE_GROUPS } from '../src/lib/modelBadgeCatalog.js';
import { parseModelOrder, moveModel, orderModels } from '../src/lib/modelOrder.js';
import { modelMatches } from '../src/lib/modelChoices.js';
import { MODEL_CATALOG } from '../src/lib/studioCatalog.js';

const choices = MODEL_BADGE_GROUPS[0].options;
const mj = 'midjourney-v8.2';

test('admin reordering never mutates defaults, selected IDs, fixed entries or personal rankings', () => {
  const order = moveModel({},'image',mj,0);
  const custom = {value:'custom',label:'自定义模型'};
  const menu = orderModels([custom,...choices],order);
  assert.equal(menu[0],custom);
  assert.equal(menu[1].value,mj);
  assert.equal(choices[0].value,'gpt-image-2.6-flare');
  const prefs = {stars:[choices[0].value,mj], recent:[choices[1].value,mj]};
  for (const key of ['stars','recent']) assert.deepEqual(modelMatches(menu,key,'',prefs).map(m=>m.value),prefs[key]);
  assert.equal(modelMatches(menu,'all','midjourney',prefs)[0].value,mj);
  assert.deepEqual(moveModel(order,'image',mj,choices.length-2),{});
  assert.equal(moveModel(order,'image',mj,-1),order);
});

test('Seedance 2.6 leads legacy video lists until an admin explicitly moves it', () => {
  const ids = MODEL_BADGE_GROUPS.find(group => group.value === 'video').options.map(item => item.value);
  assert.equal(ids[0], 'seedance-2-6');
  const legacy = ids.slice(1).reverse();
  const order = parseModelOrder({video: legacy});
  assert.deepEqual(order.video, [ids[0], ...legacy]);
  const moved = moveModel(order, 'video', ids[0], legacy.length);
  assert.deepEqual(parseModelOrder(moved).video, [...legacy, ids[0]]);
});

test('missing Flash is inserted after the original 2.6, respecting explicit admin order', () => {
  const ids = MODEL_BADGE_GROUPS.find(group => group.value === 'video').options.map(item => item.value);
  const [base, flash, ...older] = ids;
  assert.deepEqual([base,flash], ['seedance-2-6', 'seedance-2-6-flash']);
  assert.deepEqual(parseModelOrder({ video: older }), {});
  assert.deepEqual(parseModelOrder({ video: [base, ...older] }), {});
  const legacy = Object.freeze([older[0], base, ...older.slice(1)]);
  const order = parseModelOrder({ video: legacy });
  assert.deepEqual(order.video, [older[0], base, flash, ...older.slice(1)]);
  const moved = moveModel(order, 'video', flash, 0);
  assert.deepEqual(parseModelOrder(moved).video, [flash, ...legacy]);
});

test('order survives partial/older catalogs and cannot inject or drop items', () => {
  const bad = parseModelOrder({image:['retired',mj,mj,'suno'],unknown:['suno'],video:42});
  assert.deepEqual(bad.image.slice(0,2),['midjourney-v9',mj]);
  assert.equal(bad.image.length,choices.length);
  assert.deepEqual(Object.keys(bad),['image']);
  assert.deepEqual(parseModelOrder(null),{});
  const order = moveModel(moveModel(bad,'music','flowmusic',0),'image','gemini-nano-banana-2.1',0);
  const catalog = orderModels(MODEL_CATALOG,order);
  assert.equal(catalog[0].id,'nano-banana-2.1');
  assert.equal(catalog[1].id,'midjourney-v9');
  assert.equal(catalog[2].id,mj);
  assert.equal(catalog.find(model=>model.area==='music').id,'flowmusic');
  assert.deepEqual(catalog.map(m=>m.area),MODEL_CATALOG.map(m=>m.area));
  assert.deepEqual(orderModels([choices[0],choices.at(-2)],order),[choices.at(-2),choices[0]]);
});
