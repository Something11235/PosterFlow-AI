import assert from 'node:assert/strict';
import test from 'node:test';
import { adultTagRole, updateAdultTag } from '../src/lib/communityAdult.js';

const post = Object.freeze({id:'ae6fa6cd-6a80-4596-9412-e38fbc04f46b', title:'雨夜', adult:false, adult_locked:false});
const author = {viewer:{id:'owner'}};
const moderator = {viewer:{id:'staff'}, canModerate:true};
const mine = {...post, is_mine:true};
const headers = {Authorization:'Bearer test'};

test('only eligible authors and moderators can act on the R18 label', async t => {
  const locked = {...mine, adult:true, adult_locked:true};
  assert.equal(adultTagRole(mine, author), 'author');
  assert.equal(adultTagRole(locked, author), 'locked');
  assert.equal(adultTagRole(locked, moderator), 'moderator');
  assert.equal(adultTagRole(post, moderator), 'moderator');
  assert.equal(adultTagRole(post, author), null);
  assert.equal(adultTagRole(mine, {canModerate:true}), null);
  assert.equal(adultTagRole(mine, {...author,loading:true}), null);
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('ineligible request'));
  await assert.rejects(updateAdultTag(post, author, headers, true), /权限/);
  await assert.rejects(updateAdultTag(locked, author, headers, false), /权限/);
  await assert.rejects(updateAdultTag(mine, author, headers, 'false'), /请选择/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('creator and moderator change just the label, including a direct lock on an author tag', async t => {
  const calls = [];
  const replies = [[true,false], [false,false], [true,true], [false,false]];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/community/curation');
    assert.equal(init.method, 'PUT');
    assert.equal(init.headers.Authorization, headers.Authorization);
    const [adult,adult_locked] = replies[calls.length];
    const body = JSON.parse(init.body);
    assert.deepEqual(body, {action:'adult', post:post.id, active:adult});
    calls.push(body);
    return Response.json({ok:true,adult,adult_locked,title:'ignore'});
  });
  const tagged = await updateAdultTag(mine, author, headers, true);
  assert.deepEqual(tagged, {...mine, adult:true});
  assert.deepEqual(await updateAdultTag(tagged, author, headers, false), mine);
  const locked = await updateAdultTag(tagged, moderator, headers, true);
  assert.deepEqual(locked, {...tagged, adult_locked:true});
  assert.deepEqual(await updateAdultTag(locked, moderator, headers, false), mine);
  assert.equal(calls.length, 4);
  assert.equal(mine.adult, false);
});

test('a stale role, failed response or malformed acknowledgement cannot reveal the original post', async t => {
  const tagged = Object.freeze({...mine, adult:true});
  const replies = [
    Response.json({error:'权限不足'}, {status:403}),
    Response.json({ok:true}),
    Response.json({ok:true, adult:false, adult_locked:true}),
    Response.json({ok:false, adult:false, adult_locked:false}),
    Response.json({ok:true, adult:true, adult_locked:false}),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift());
  await assert.rejects(updateAdultTag(tagged, author, headers, false), {status:403, message:'权限不足'});
  while (replies.length) await assert.rejects(updateAdultTag(tagged, author, headers, false), /未确认/);
  assert.equal(tagged.adult, true);
});
