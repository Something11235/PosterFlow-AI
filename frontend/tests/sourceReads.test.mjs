import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sourceReads} from '../src/lib/spatial/sourceReads.js';
import {sourceProject,checkpointLimit} from '../src/lib/spatial/source.js';
import {checkpointOf,prepareStudioRequest} from '../src/lib/spatial/generation.js';
import {countTokens} from '../src/lib/contextTokens.js';

const model='gpt-6.3-astra';
const rates={scoped_reads:true,token_budget:true,input_limit:250000,body_limit:4300000,
  input_overhead:187,repair_overhead:124,continuation_overhead:210,patch_continuation_overhead:142,
  read_overhead:30,tail_overhead:20,image_bound:8192,search_bound:8192,
  multifile:{input_overhead:361,continuation_overhead:501,repair_overhead:220,patch_continuation_overhead:338,target_overhead:43}};
const game={...sourceProject('game','<html><body><script src="shared.js"></script><script src="levels.js"></script><script src="audio.js"></script></body></html>'),
  files:[{name:'shared.js',content:'function buildMap(n){return n;}'},
    {name:'levels.js',content:'const 关卡=buildMap(6);'},
    {name:'audio.js',content:'const privateSound="ONLY_AUDIO";'}]};
const draft={modify:true,project:game,prompt:'把关卡改成第七关',targetFile:'levels.js'};
const options={kind:'game',model,rates,images:[],content:draft.prompt};
const textFor=view=>'\n当前作品数据：\n'+JSON.stringify(view);

test('the model sees named files and dependencies, the server still receives the original to merge',async()=>{
  const view=sourceReads(game,draft.targetFile,draft.prompt);
  assert.deepEqual(view.files,['index.html','shared.js','levels.js','audio.js']);
  assert.deepEqual(view.reads.map(r=>r.file),['shared.js','levels.js']);
  assert.ok(!textFor(view).includes('ONLY_AUDIO'));
  const result=await prepareStudioRequest(options,draft);
  const {studio}=result.body;
  assert.equal(studio.base,game);
  assert.equal(studio.target_file,'levels.js');
  assert.deepEqual(studio.reads,game.files.slice(0,2).map(f=>({file:f.name,start:0,end:Buffer.byteLength(f.content)})));
  const counts=await countTokens(model,[options.content,'levels.js',textFor(view)]);
  assert.equal(result.size,counts.reduce((a,b)=>a+b)+rates.multifile.repair_overhead+rates.read_overhead+rates.multifile.target_overhead);
  assert.deepEqual(result.reading.files.map(f=>f.name),['shared.js','levels.js']);
  assert.ok(!JSON.stringify(result.reading).includes('buildMap'));
  assert.equal((await prepareStudioRequest({...options,rates:{...rates,scoped_reads:false}},draft)).body.studio.reads,undefined);
});

test('automatic selection follows the request, even at the end of a long prompt',()=>{
  for(const query of ['请把音效调低','需求'.repeat(9000)+'\n修改 audio.js']){
    assert.deepEqual(sourceReads(game,'',query).reads.map(r=>r.file),['audio.js']);
  }
  assert.equal(sourceReads(game,'','整体优化'),null);
  assert.deepEqual(sourceReads({...game,files:[{name:'empty.js',content:''}]},'empty.js','新增一段动画').reads,
    [{file:'empty.js',start:0,end:0,text:''}]);
});

test('a large game or 3D file only reads relevant UTF-8 spans with the exact error line',async()=>{
  const filler='//海面🌊 ABC\n'.repeat(27000);
  const marker='const boatSize=13;';
  for(const kind of ['3d','game']){
    const code=(kind==='3d'?'const group=new THREE.Group();scene.add(group);\n':'<html><body><script>\n')+
      filler+marker+'\n'+filler+(kind==='3d'?'':'</script></body></html>');
    const project=sourceProject(kind,code);
    const name=kind==='3d'?'scene.js':'index.html';
    for(const prompt of ['修复第 27002 行第 6 列','修改 boatSize']) {
      const {body,reading,size}=await prepareStudioRequest({...options,kind,content:prompt},
        {project,modify:true,prompt,repair:true,repairPrompt:prompt});
      assert.ok(size<100000);
      const bytes=Buffer.from(code);
      const pieces=body.studio.reads.map(({file,start,end})=>{
        assert.equal(file,name);
        return new TextDecoder('utf8',{fatal:true}).decode(bytes.subarray(start,end));
      });
      assert.ok(pieces.some(s=>s.includes(marker)));
      assert.ok(reading.files[0].bytes<reading.files[0].total);
      assert.ok(reading.files[0].bytes<=96*1024);
    }
  }
});

test('an interrupted edit keeps its read scope and exact prefix while only sending the suffix to the model',async()=>{
  const checkpoint='{"edits":[{"file":"levels.js","before":"const 关卡=buildMap(6);","after":"'+'⛵🌊'.repeat(15000);
  const {body:{studio},size,reading}=await prepareStudioRequest(options,{...draft,checkpoint});
  assert.equal(studio.continuation,checkpoint);
  assert.deepEqual(studio.reads,(await prepareStudioRequest(options,draft)).body.studio.reads);
  const suffix=new TextDecoder('utf8',{fatal:true}).decode(Buffer.from(checkpoint).subarray(studio.tail_start));
  assert.ok(reading.tail>4096 && reading.tail<=48*1024 && checkpoint.endsWith(suffix));
  const view=sourceReads(game,draft.targetFile,draft.prompt);
  const counts=await countTokens(model,[options.content,'levels.js',textFor(view),'\n续写前缀：\n'+suffix]);
  assert.equal(size,counts.reduce((a,b)=>a+b)+rates.multifile.patch_continuation_overhead+
    rates.read_overhead+rates.tail_overhead+rates.multifile.target_overhead);
  const exact=checkpoint+'x'.repeat(checkpointLimit-Buffer.byteLength(checkpoint));
  assert.equal(checkpointOf(draft,exact),exact);
  assert.equal(checkpointOf(draft,exact+'x'),'');
  const legacy=await prepareStudioRequest(options,{...draft,checkpoint:'<<<FILE levels.js>>>\nconst 关卡='});
  assert.equal(legacy.body.studio.reads,undefined);
});
