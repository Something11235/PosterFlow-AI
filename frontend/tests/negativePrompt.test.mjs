import test from 'node:test';
import assert from 'node:assert/strict';
import { negativePromptFields, supportsNegativePrompt } from '../src/lib/negativePrompt.js';
import { IMAGE_MODEL_OPTIONS, imagePickerOptions, loadProviderConfig } from '../src/lib/provider.js';

const model = 'custom-diffusion';
const custom = {model, endpoint:'https://provider.example/v1/images/generations', supportsNegativePrompt:true};

test('the negative prompt is separate and only sent to the exact opted-in custom model', () => {
  const fields = (value, config = custom) => negativePromptFields(model, 'own_key', value, config);
  assert.equal(supportsNegativePrompt(model, 'own_key', custom), true);
  assert.deepEqual(fields(' 行人、车辆 '), {negative_prompt:'行人、车辆'});
  for (const empty of ['', '   ', null, undefined, {}]) assert.deepEqual(fields(empty), {});
  for (const supportsNegativePrompt of [undefined, false, 'true']) {
    assert.deepEqual(fields('行人', {...custom, supportsNegativePrompt}), {});
  }
  assert.deepEqual(fields('行人', {...custom, model:'other-model'}), {});
  assert.deepEqual(negativePromptFields(model, 'platform', '车辆', custom), {});
  for (const endpoint of ['bad', 'http://provider.example', 'https://api.apimart.ai', 'https://api.buytoken.work',
    'https://api.openai.com/v1/images/generations', 'https://openrouter.ai/api/v1/images']) {
    assert.deepEqual(fields('行人', {...custom, endpoint}), {});
  }
});

test('switching built-in models preserves the draft and sends negative_prompt only for Midjourney', () => {
  const draft = '车辆';
  for (const {value} of IMAGE_MODEL_OPTIONS) {
    const midjourney = ['midjourney-v9', 'midjourney-v8.2', 'midjourney-niji-8'].includes(value);
    for (const mode of ['own_key', 'platform']) {
      assert.deepEqual(negativePromptFields(value, mode, draft, {...custom, model:value}), midjourney ? {negative_prompt:draft} : {});
      assert.deepEqual(negativePromptFields(value, mode, '   ', {...custom, model:value}), {});
    }
  }
  assert.deepEqual(negativePromptFields(model, 'own_key', draft, custom), {negative_prompt:draft});
});

test('only the bound model at the exact endpoint can reuse the opt-in', () => {
  const saved = loadProviderConfig(custom);
  assert.equal(saved.customModel, model);
  assert.equal(saved.customModelEndpoint, custom.endpoint);
  for (const changed of [
    {...saved, endpoint:custom.endpoint + '/other'},
    {...saved, model:'other-model'},
    {...saved, customNegativePrompt:'true'},
  ]) {
    assert.deepEqual(negativePromptFields(changed.model, 'own_key', '水印', changed), {});
  }
  assert.equal(loadProviderConfig({...saved, endpoint:custom.endpoint + '/other'}).customModel, '');
  assert.deepEqual(negativePromptFields(model, 'own_key', '水印', saved), {negative_prompt:'水印'});
});

test('custom model stays selectable once, never in platform mode or after retirement', () => {
  const builtin = IMAGE_MODEL_OPTIONS[0].value;
  const ids = (active, mode, saved) => imagePickerOptions(active, mode, saved).map(option => option.value);
  assert.equal(ids(builtin, 'own_key', model)[0], model);
  assert.equal(ids(model, 'own_key', model).filter(id => id === model).length, 1);
  assert.deepEqual(ids(builtin, 'platform', model), IMAGE_MODEL_OPTIONS.map(option => option.value));
  for (const retired of ['seedream-5-0-lite', 'gpt-image-2']) {
    assert.equal(ids(builtin, 'own_key', retired).includes(retired), false);
    assert.equal(loadProviderConfig({...custom, model:retired}).customModel, '');
  }
});
