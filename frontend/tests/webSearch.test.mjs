import test from 'node:test';
import assert from 'node:assert/strict';
import {searchIntent,readSearchReply,needsResearch,researchContext} from '../src/lib/webSearch.js';

test('search follows typed requests and opt-out, not embedded material',()=>{
  for (const value of ['帮我搜海边灯塔', '查一下最近的 NASA 新闻', '请上网了解形制', 'Godot 最新版本', 'search the web for news']) {
    assert.equal(searchIntent(value),'answer');
  }
  assert.equal(searchIntent("加入搜索框"),"auto");
  assert.equal(searchIntent("做一个发光小岛"),"auto");
  assert.equal(searchIntent("不要联网查最新消息"),undefined);
  assert.equal(searchIntent("帮我搜【联网参考】摘要"),undefined);
  assert.equal(readSearchReply('{"text":"ok","sources":[]}',true).text,'ok');
});
test('only expose verified HTTPS sources',()=>{
  const reply=url=>JSON.stringify({text:'ok',sources:[{title:'news',url}]});
  assert.equal(readSearchReply(reply('https://example.org')).text,'ok');
  assert.throws(()=>readSearchReply(reply('javascript:alert(1)')));
  assert.throws(()=>readSearchReply('{"text":"fake","sources":[]}'));
});
test('DeepSeek lookup sends only the question and recovers an interrupted search without a second POST',async()=>{
  assert.equal(needsResearch('deepseek-v4.1-flash','帮我搜原文'),true);
  assert.equal(needsResearch('deepseek-v4.1-flash','写一首诗'),false);
  const calls=[];
  const ref=await researchContext({},'帮我搜原文',async (_,id,body)=>{
    calls.push({id,body});
    if (body) throw new Error('connection lost');
    return {status:'succeeded',reply:JSON.stringify({text:'news',sources:[{url:'https://example.org'}]})};
  });
  assert.equal(calls.length,2);
  assert.equal(calls[0].id,calls[1].id);
  assert.equal(calls[1].body,null);
  assert.deepEqual(calls[0].body.messages,[{role:'user',content:'帮我搜原文'}]);
  assert.match(ref.context,/example\.org/);
});
