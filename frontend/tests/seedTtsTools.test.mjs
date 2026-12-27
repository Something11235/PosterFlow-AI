import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SEED_TTS_MODEL } from '../src/lib/audioModels.js';
import { buildSeedAudioRequest, defaultSeedAudio } from '../src/lib/seedAudio.js';
import { speechTags, insertSpeechTag } from '../src/lib/seedTtsTags.js';
import { systemVoiceSample } from '../src/lib/seedTtsSamples.js';

test('Seed TTS default fidelity mode sends the 19 controls and 17 vocalizations literally', () => {
  assert.deepEqual(speechTags.map(group => group.tags.length), [12, 7, 17]);
  const tags = speechTags.flatMap(group => group.tags);
  assert.equal(new Set(tags).size, 36);
  const form = defaultSeedAudio('tts', SEED_TTS_MODEL);
  for (const tag of tags) {
    assert.match(tag, /^\p{Script=Han}+$/u);
    const {text} = insertSpeechTag('你好', 0, tag);
    assert.equal(buildSeedAudioRequest({...form, prompt:text}).parameters.prompt, '[' + tag + ']你好');
  }
});

test('insert at the caret without replacing text, splitting Unicode or exceeding the code point limit', () => {
  assert.deepEqual(insertSpeechTag('你🌊好', 3, '笑声'), {text:'你🌊[笑声]好', caret:7});
  assert.deepEqual(insertSpeechTag('你🌊好', 2, '笑声'), {text:'你🌊[笑声]好', caret:7});
  assert.equal(insertSpeechTag('🌊'.repeat(9996), 0, '开心').text.length, 19996);
  assert.equal(insertSpeechTag('好'.repeat(9997), 0, '开心'), null);
});

test('system samples only use public official files for catalog voice IDs', () => {
  const source = readFileSync(new URL('../../backend/seed_tts.py', import.meta.url), 'utf8');
  const ids = [...source.matchAll(/"(multi_[\w-]+_v3_uranus_bigtts)": "/g)].map(match => match[1]);
  assert.equal(ids.length, 69);
  for (const id of ids) {
    assert.match(systemVoiceSample(id), /^https:\/\/portal\.volccdn\.com\/obj\/volcfe\/cloud-universal-doc\/upload_[a-f0-9]{32}\.(mp3|wav)$/);
  }
  for (const id of ['团子', 'constructor', '__proto__', 'https://example.com/not-a-sample.mp3', '', {}, null]) {
    assert.equal(systemVoiceSample(id), null);
  }
});
