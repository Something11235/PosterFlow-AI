import { test } from 'node:test';
import assert from 'node:assert/strict';
import { astra, brief, extractSource, directVideo } from '../src/lib/codeVideo/director.js';
import { validateProject, dimensions, titleOf, durationOf, autoSettings } from '../src/lib/codeVideo/project.js';

const project = {
  format:'posterflow-motion-1',prompt:'制作片头',source:'// 《潮汐》\nctx.fillRect(0,0,w,h);',
  ratio:'9:16',duration:15,fps:60,bpm:120,images:[],music:'score',track:null,effort:'high',
};

test('code-video project boundary rejects invalid settings and drops session fields',()=>{
  assert.deepEqual(validateProject({...project,apiKey:'dummy',request_id:'x'}),project);
  for(const changes of [{duration:121},{duration:4},{fps:25},{ratio:'bad'},{music:'file'},
    {images:[{jpeg:'https://example.com/a'}]},{track:{base64:'<html>',name:'x'}}]){
    assert.throws(()=>validateProject({...project,...changes}));
  }
  assert.deepEqual(dimensions('9:16',1080),{width:1080,height:1920});
  assert.deepEqual(dimensions('16:9',720),{width:1280,height:720});
  assert.deepEqual(dimensions('1:1',1080),{width:1080,height:1080});
});

test('saved video drafts preserve DeepSeek with thinking off and exclude private service fields',()=>{
  const film={...project,platformModel:'deepseek-v4.1-flash',effort:'none'};
  assert.deepEqual(validateProject({...film,endpoint:'https://example.org',apiKey:'fixture',profile:{mode:'own_key'}}),film);
  assert.throws(()=>validateProject({...film,effort:'unknown'}));
});

test('model selects duration, prior timing is only shown on revision',()=>{
  assert.match(brief(project),/@duration/);
  assert(!brief(project).includes('15 秒'));
  assert.match(brief(project,project.source),/15 秒/);
  assert.equal(durationOf('// 《潮》\n// @duration 41\nctx.fill();',15),41);
  assert.equal(durationOf('// @duration: 128s',15),120);
  assert.equal(durationOf('ctx.fill();\n// @duration 2',15),15);
  assert.equal(durationOf('// @duration 1+2',15),15);
});

test('automatic picture and sound direction keeps local audio private and follows its tempo',()=>{
  const track={name:'private-song.mp3',base64:'secret-audio',analysis:{seconds:33,bpm:96,offset:.2,accents:[1.45,3.95]}};
  const scripts=[{name:'开场.md',text:'第一幕是海鸟'}];
  const source='// 《试片》\n// @duration 32\n// @ratio 1:1\n// @bpm 145\n// @music score\nctx.fill();';
  const prompt=brief({...project,track,scripts});
  assert(prompt.includes('第一幕是海鸟')&&prompt.includes('96 BPM')&&prompt.includes('1.45'));
  assert(!prompt.includes(track.base64)&&!prompt.includes(track.name));
  const result=autoSettings({...project,track},source);
  assert.equal(result.bpm,96);assert.equal(result.ratio,'1:1');
  assert.equal(result.music,'file');assert.equal(result.duration,32);
  assert.equal(autoSettings(project,source).bpm,145);
  assert.equal(autoSettings(project,source.replace('score','none')).music,'none');
  assert.equal(autoSettings(project,source.replace('1:1','12:2')).ratio,project.ratio);
});

test('director keeps creative requirements while isolating previous source to revise mode',()=>{
  assert(!brief(project).includes(project.source));
  assert(brief(project,project.source).includes(project.source));
  assert.equal(titleOf(project.source),'潮汐');
  assert.equal(extractSource('说明\n```javascript\n'+project.source+'\n```'),project.source);
  assert.throws(()=>extractSource('```js\n1\n```\n```js\n2\n```'));
  assert.throws(()=>extractSource('<html>'));
});

test('Astra uses stoppable chat, safe continuation and query-only recovery',async t=>{
  const calls=[],receipts=[],pending=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push({url,method:opts.method,body:opts.body && JSON.parse(opts.body)});
    return Response.json(receipts.shift());
  });
  const opts={project,headers:{},signal:new AbortController().signal,checkpoint:x=>pending.push(x),status:()=>{},stream:()=>{}};
  const result=(reply,extra={})=>({status:'succeeded',reply,billing:{status:'settled',charged_credits:'0.0345'},...extra});
  const packed=JSON.stringify({text:'// 《潮汐》\n',sources:[]});
  receipts.push(result(packed,{continuation_reason:'length'}),result('ctx.fillRect(0,0,w,h);'));
  const generated=await directVideo(opts);
  assert.deepEqual(generated,{source:project.source,charge:0.069});
  assert.equal(calls[0].body.model,astra);
  assert.equal(calls[0].body.allow_stop,true);
  assert.equal(calls[0].body.reasoning_effort,'high');
  assert.equal(calls[1].body.continuation,'// 《潮汐》\n');
  assert.notEqual(calls[1].body.request_id,calls[0].body.request_id);
  const recovery=pending.find(x=>x?.incomplete);
  receipts.push(result('ctx.fillRect(0,0,w,h);'));
  assert.deepEqual(await directVideo({...opts,recovery}),generated);
  assert.equal(calls.length,3);
  assert.equal(calls[2].method,'GET');
  assert.equal(calls[2].url,'/api/chat/requests/'+recovery.rid);
});
