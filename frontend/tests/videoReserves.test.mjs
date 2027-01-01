import test from 'node:test';
import assert from 'node:assert/strict';
import { videoQuote, defaultVideoForModel } from '../src/lib/video.js';
import { videoCost } from '../src/lib/videoPricing.js';

const defaults = [
  ['seedance-2.5',11,12.5], ['seedance-2.0',16,18], ['kling-v4.5-preview',22,24.5],
  ['wan3.0-video',15,16.5], ['seedance-2-6',28,34], ['seedance-2-5-flash',16,19.5],
  ['seedance-2.0-fast',9.5,11.5], ['muse-video-2-ext',3,4], ['MiniMax-H3',10.5,13],
  ['MiniMax-H3-Max',6.5,8], ['happywan',19,23], ['happywan-prime',28.5,34.5],
  ['gemini-omni-1.1-flash',19.5,23.5], ['seedance-2.0-mini',2.5,3.5],
  ['seedance-2-6-flash',9,14.5], ['flux-3-video',15.5,24.5],
];
for (const [model,estimate,hold] of defaults) {
  test('Default estimated and reserved credits · ' + model, () => {
    const q = videoQuote(defaultVideoForModel(model), [], undefined, {verified:false});
    assert.deepEqual([q.text,q.units,q.reservedText,q.reservedUnits],
      [String(estimate),estimate*10000,String(hold),hold*10000]);
  });
}

test('A 5s Seedance 2.6 shot at 1080p holds 83 total. The raw cost still sets the 4K cap.', () => {
  const model='seedance-2-6';
  const q=videoQuote({...defaultVideoForModel(model),resolution:'1080p'});
  assert.deepEqual([q.text,q.reservedText],['69','83']);
  for (const name of ['seedance-2-6','seedance-2.0','gemini-omni-1.1-flash']) {
    const v=videoCost(name,{[name]:{'4K':0.2}},{tier:'4K',outputMs:5000});
    assert.deepEqual([v.text,v.reservedText],['22.5','35.5']);
  }
  assert.equal(videoCost('seedance-2.0',{'seedance-2.0':{'4K-input':0.2}},
    {tier:'4K-input',outputMs:4000,referenceMs:1000}).reservedText,'35.5');
});

test('First/last images keep 10%. Video references and auto duration use 20% even if billed time matches.', () => {
  const frames=['first_frame','last_frame'].map(role=>({kind:'image',role}));
  for (const name of ['seedance-2.0','seedance-2.5','wan3.0-video']) {
    const base={...defaultVideoForModel(name),resolution:'720p',duration:6};
    const rates={[name]:{'720P':0.1,'720P-input':0.1}};
    const quote=(duration,refs)=>videoQuote({...base,duration},refs,undefined,{rates,verified:false});
    assert.deepEqual([quote(6,frames).text,quote(6,frames).reservedText],['13.5','15']);
    const ref=quote(5,[{kind:'video',duration_ms:1000}]);
    assert.deepEqual([ref.text,ref.reservedText],['13.5','16.5']);
    if(name!=='seedance-2.0') {
      const auto=quote(-1,[]);
      assert.deepEqual([auto.text,auto.reservedText],['66.5','80']);
    }
  }
});

test('Rounding at half credits can never raise an existing hold, including tiny custom prices', () => {
  for(const [model] of defaults.slice(0,2)) {
    for(const [price,amount] of [[0.001,0.5],[0.2,25]]) {
      const v=videoCost(model,{[model]:{'720P':price}},{tier:'720P',outputMs:5000});
      assert.equal(Number(v.reservedText),amount);
    }
  }
});
