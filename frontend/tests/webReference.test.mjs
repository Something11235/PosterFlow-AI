import test from 'node:test';
import assert from 'node:assert/strict';
import {excerpt,prepareInsertion,publicLink,readWebReference,referenceFile,referenceLinks} from '../src/lib/webReference.js';

const page={url:'https://example.org/page?tracking=value',title:'Page Title'};
test('recognize Chinese and Markdown URLs without collecting credentials or initiating network access',()=>{
  const url='https://example.org/a(b)';
  assert.deepEqual(referenceLinks('看这里（'+url+'），还有 [link]('+url+')。https://user:pwd@example.org/path'),[url]);
  assert.deepEqual(referenceLinks('参考 https://a.com/one，和 https://b.com/two。'),['https://a.com/one','https://b.com/two']);
  assert.equal(referenceLinks('https://example.org/'+')'.repeat(30000)).length,0);
  for(const invalid of ['file:///tmp','https://me:pwd@example.org','http://example.org/','data:text/plain,x','abc'])
    assert.throws(()=>publicLink(invalid));
});
test('insertion preserves other links and instructions, including when one URL prefixes another',()=>{
  const link='https://example.org/a';
  const opts={page,link,value:'参考 '+link+'bc 与 '+link,text:' 一段描述 ',maxLength:250};
  const result=prepareInsertion(opts);
  assert.equal(result.next,'参考 '+link+'bc 与\n\n【网页参考 · example.org · Page Title】\n一段描述\n【网页参考结束】');
  assert.equal(result.room,250-result.next.length+4);
  assert.equal(prepareInsertion({...opts,plain:true,value:link}).next,'一段描述');
  assert.equal(prepareInsertion({...opts,value:'朗读',plain:true}).next,'朗读\n\n一段描述');
  assert.equal(excerpt('甲🌱乙',2),'甲');
});
test('only send a URL to the same-origin endpoint, fetch images separately, surface server errors',async t=>{
  const urls=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,'/api/web-reference');
    assert.equal(init.redirect,'error');
    const data=JSON.parse(init.body);
    urls.push(data);
    if(data.image)return Response.json({image:'data:image/jpeg;base64,YWJj'});
    if(data.url.endsWith('/fail'))return Response.json({message:'需登录网页无法读取'},{status:422});
    return Response.json({...page,text:'正文',images:[{url:'https://example.org/a.jpg',alt:'示例'}]});
  });
  const body=await readWebReference(page.url,{});
  assert.equal(body.text,'正文');
  assert.deepEqual(urls,[{url:page.url}]);
  const img=await readWebReference(body.images[0].url,{},undefined,true);
  assert.deepEqual(urls[1],{url:body.images[0].url,image:true});
  const file=referenceFile(img,0);
  assert.equal(file.type,'image/jpeg');
  assert.equal(file.size,3);
  await assert.rejects(readWebReference('https://example.org/fail',{}),/需登录网页/);
});
