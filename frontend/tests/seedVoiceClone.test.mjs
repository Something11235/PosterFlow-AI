import test from 'node:test';
import assert from 'node:assert/strict';
import {voiceCloneRequest} from '../src/lib/seedVoiceClone.js';

const authHeaders={Authorization:'Bearer account-fixture','X-Music-Api-Key':'other-key','X-Billing-Mode':'platform'};
const apiKey='voice-fixture';

test('voice registration sends FormData only to the dedicated same-origin route',async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  const body=new FormData();
  body.append('sample',new Blob(['a voice sample']),'sample.wav');
  let request;
  globalThis.fetch=async(url,init)=>{
    request={url, ...init};
    return Response.json({speaker_id:'S_abc',ready:false,demo_audio:'javascript:invalid'});
  };
  assert.deepEqual(await voiceCloneRequest('register',{authHeaders,apiKey,body}),{id:'S_abc',ready:false,failed:false,demo:''});
  assert.equal(request.url,'/api/seed-audio/clone/register');
  assert.equal(request.body,body);
  assert.equal(request.redirect,'error');
  assert.deepEqual(Object.fromEntries(request.headers),{authorization:authHeaders.Authorization,'x-voice-api-key':apiKey});
});

test('synthesis returns only a confirmed audio payload and does not retry',async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  let calls=0;
  globalThis.fetch=async()=>{
    calls++;
    if(calls===1) return new Response('fixture',{headers:{'Content-Type':'audio/mpeg'}});
    if(calls===2) return Response.json({error:'音色未就绪'},{status:409});
    throw new Error('unconfirmed');
  };
  const send=()=>voiceCloneRequest('synthesize',{authHeaders,apiKey,body:{speaker_id:'S_abc'}});
  assert.equal(await (await send()).text(),'fixture');
  await assert.rejects(send(),/音色未就绪/);
  await assert.rejects(send(),/避免重复提交/);
  await assert.rejects(voiceCloneRequest('status',{authHeaders,apiKey:'',body:{}}),/API Key/);
  assert.equal(calls,3);
});
