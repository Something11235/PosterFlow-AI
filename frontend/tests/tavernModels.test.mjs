import test from 'node:test';
import assert from 'node:assert/strict';
import { requestTavernReply } from '../src/lib/tavernClient.js';
import { readTavernModel, rememberTavernModel, tavernModelOptions, tavernModelUnavailable, tavernServiceProfile, tavernSettings } from '../src/lib/tavernModels.js';

const deep = 'deepseek-v4.1-flash', gpt = 'gpt-6.3-astra', sol = 'gpt-6.2-sol';
const rows = [gpt, sol, deep].map(id => ({
  id, output_limit: id === deep ? 393216 : 128000, supports_temperature: id === deep,
  pricing: { model: id, billing_enabled: true, rates: id === deep ? { output: '24' } : { output: '120', cache_write: '30' } },
}));
const options = tavernModelOptions({ models: rows, model: deep, pricing: rows[2].pricing });
const selected = (id, profile = { mode: 'platform' }) => tavernSettings(profile, id, options.find(item => item.value === id));

test('first visit uses DeepSeek regardless of catalog order, only public IDs are saved per account', t => {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'localStorage', previous) : delete globalThis.localStorage);
  assert.equal(readTavernModel('one'), deep);
  rememberTavernModel('one', gpt);
  rememberTavernModel('one', 'private-connection');
  assert.equal(readTavernModel('one'), gpt);
  assert.equal(readTavernModel('guest'), deep);
  assert.equal(readTavernModel('two'), deep);
  assert.deepEqual([...data.values()], [gpt]);
  data.set([...data.keys()][0], 'private-connection');
  assert.equal(readTavernModel('one'), deep);
});

test('server catalog selects the matching rate card, supports older configs and does not invent prices', () => {
  assert.deepEqual(options.map(option => option.value), [gpt, sol, deep]);
  assert.equal(options[0].pricing.rates.cache_write, '30');
  assert.equal(options[2].pricing.rates.output, '24');
  assert.deepEqual(tavernModelOptions({ model: deep, pricing: rows[2].pricing }), [options[2]]);
  assert.deepEqual(tavernModelOptions({ loadFailed: true }), []);
  const [item] = tavernModelOptions({ models: [{ ...rows[0], output_limit: 4096, pricing: rows[2].pricing }] });
  assert.equal(item.pricing, null);
  assert.equal(tavernSettings({ mode: 'platform' }, gpt, item).maxTokens, 4096);
  assert.equal(tavernModelOptions({ models: [{ ...rows[0], pricing: { billing_enabled: false } }] })[0].disabled, true);
});

test('platform selection keeps the original cap for larger models and the legacy explicit 1024 preference', () => {
  const profile = { mode: 'platform', model: 'private-model', maxTokens: 190000, temperature: 1.5 };
  const smaller = selected(gpt, profile);
  assert.equal(smaller.model, gpt);
  assert.equal(smaller.maxTokens, 128000);
  assert.equal(smaller.supportsTemperature, false);
  const saved = tavernServiceProfile(smaller, { billingMode: 'platform', maxTokens: smaller.platformMaxTokens, temperature: smaller.temperature });
  assert.equal(selected(deep, saved).maxTokens, 190000);
  assert.equal(selected(deep, saved).temperature, 1.5);
  assert.equal(selected(gpt, { ...profile, maxTokens: 1024 }).maxTokens, 1024);
});

test('a removed or disabled model cannot silently switch the account to a different paid model', () => {
  const config = { platform_configured: true, models: [rows[2]] };
  const selected = tavernModelOptions(config).find(option => option.value === gpt);
  assert.equal(tavernModelUnavailable(config, selected), true);
  assert.equal(tavernSettings({ mode: 'platform' }, gpt, selected).model, gpt);
  assert.equal(tavernModelUnavailable(config, { disabled: true }), true);
  assert.equal(tavernModelUnavailable({ platform_configured: false }, options[0]), true);
  assert.equal(tavernModelUnavailable({ loadFailed: true }, selected), false);
  assert.equal(tavernModelUnavailable(config, options[2]), false);
});

test('platform chat, assist and summary use the chosen model, helper limits and no relay headers', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true, content: 'ok' }));
  const messages = [{ role: 'user', content: 'hello' }];
  const requestId = '11111111-1111-4111-8111-111111111111';
  for (const model of [gpt, sol, 'claude-opus-5-6', deep]) {
    for (const [kind, cap] of [['chat', model === deep ? 393216 : 128000], ['assist', 1024], ['summary', 2048]]) {
      const settings = { ...selected(model), maxTokens: 393216, apiKey: 'synthetic-only-key', ownModel: 'private-name' };
      await requestTavernReply({ settings, messages, requestId, kind });
      const [, request] = fetch.mock.calls.at(-1).arguments;
      const body = JSON.parse(request.body);
      assert.equal(body.model, model);
      assert.equal(body.kind, kind);
      assert.equal(body.max_tokens, cap);
      assert.equal(body.temperature, model === deep ? 0.8 : undefined);
      assert.equal(request.headers.has('X-Tavern-Api-Key'), false);
      assert.doesNotMatch(request.body, /synthetic-only-key|private-name/);
    }
  }
});
