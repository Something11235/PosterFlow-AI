import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { readScript, scriptAccept, validateScripts } from '../src/lib/codeVideo/scripts.js';

test('code video reads subtitle timing and source as inert local text',async t=>{
  const request=t.mock.method(globalThis,'fetch',async()=>{throw new Error('unexpected network');});
  const formats=scriptAccept.split(',');
  for (const ext of ['txt','md','srt','vtt','csv','json','js','ts','jsx','py','html','docx','pdf','pptx','xlsx'])
    assert.ok(formats.includes('.'+ext));
  const captions='1\r\n00:00:00,500 --> 00:00:03,000\r\n出发';
  assert.deepEqual(await readScript(new File(['\uFEFF'+captions],'台词.SRT')),
    {name:'台词.SRT',text:captions.replaceAll('\r\n','\n')});
  const js='   throw Error("reference only"); fetch("https://example.com/");';
  assert.equal((await readScript(new File([js],'场景.js'))).text,js);
  const le=new Uint8Array([255,254,65,0,66,0]);
  assert.equal((await readScript(new File([le],'title.txt'))).text,'AB');
  assert.equal(request.mock.callCount(),0);
});

test('code video rejects unsupported formats, binary data, empty and oversized scripts',async()=>{
  for(const file of [new File(['x'],'file.exe'),new File(['x'],'txt'),new File([],'blank.md'),
    new File(['a\0b'],'clip.txt'),new File([new Uint8Array([0xfe,4])],'test.py'),
    new File(['a'.repeat(120001)],'too-long.csv'),{size:24*1024*1024+1,name:'scene.pdf'}])
    await assert.rejects(readScript(file),/\p{Script=Han}/u);
  const doc=zipSync({'word/document.xml':strToU8('<!DOCTYPE test><document/>')});
  await assert.rejects(readScript(new File([doc],'bad.docx')),/外部声明/);
});

test('script validation strips unknown fields and applies aggregate project limits',()=>{
  const script={name:'分镜.md',text:'帆船',request_id:'drop',file:'ignore'};
  assert.deepEqual(validateScripts(),[]);
  assert.deepEqual(validateScripts([script]),[{name:script.name,text:script.text}]);
  assert.equal(validateScripts(Array(4).fill({...script,text:'字'.repeat(30000)})).length,4);
  assert.throws(()=>validateScripts(Array(5).fill(script)),/4/);
  assert.throws(()=>validateScripts([script,{...script,text:'a'.repeat(119999)}]),/12 万/);
  for(const invalid of [null,'text',[null],[{...script,name:'x\ny.js'}],[{...script,name:'x.zip'}],
    [{...script,text:' '}],[{...script,text:123}]])assert.throws(()=>validateScripts(invalid));
});
