import {test} from 'node:test';
import assert from 'node:assert/strict';
import {countTokens} from '../src/lib/contextTokens.js';
import {sourceProject} from '../src/lib/spatial/source.js';
import {checkProject,importFile,newProject,exportFile} from '../src/lib/spatial/projects.js';
import {prepareStudioRequest} from '../src/lib/spatial/generation.js';
import {projectTasks,projectWorks,settledGeneration} from '../src/lib/spatial/records.js';
import {offlinePage,prepareSceneSource,restoreProject} from '../src/lib/spatial/previewPage.js';

const rates={token_budget:true,scoped_reads:true,input_limit:250000,input_overhead:270,continuation_overhead:350,
  image_bound:8192,search_bound:8192,tail_overhead:28,scene:{input_overhead:328,continuation_overhead:396}};
const model='gpt-6.3-astra';
const content='请联网查找资料，搭建场景';
const options={kind:'3d',model,images:[],content,search:'auto',rates};

test('resume includes the full scene for repair if it fits, otherwise uses a measured UTF-8 tail',async()=>{
  const checkpoint=('const T=THREE,world=new T.Group();scene.add(world);\n'+'// 雨水 🌧️\n'.repeat(7300)).slice(0,71280)+'x';
  assert.equal(checkpoint.length,71281);
  const draft={...newProject('3d','雨夜',sourceProject('3d')),checkpoint,prompt:content};
  const [description,source]=await countTokens(model,[content,'\n续写前缀：\n'+checkpoint]);
  const full=await prepareStudioRequest(options,draft);
  assert.equal(full.size,description+source+rates.continuation_overhead);
  assert.ok(full.reading.fullScene);
  assert.equal(full.body.studio.continuation,checkpoint);
  assert.equal(full.body.studio.tail_start,undefined);
  assert.equal(full.body.web_search,undefined);
  const narrow=await prepareStudioRequest({...options,rates:{...rates,input_limit:full.size-1}},draft);
  const studio=narrow.body.studio;
  assert.equal(studio.continuation,checkpoint);
  assert.ok(studio.tail_start>0);
  const tail=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(checkpoint).subarray(studio.tail_start));
  assert.equal(narrow.reading.tail,Buffer.byteLength(tail));
  assert.ok(narrow.reading.tail<=49152);
  assert.equal((await prepareStudioRequest({...options,rates:{...rates,input_limit:narrow.size-1}},draft)).pause,'capacity');
  const failed=settledGeneration(draft,'1234','failed','refunded','AI_CHAT_RESULT_INVALID','0');
  assert.equal(failed.checkpoint,checkpoint);
  assert.match(projectTasks([{...draft,...failed}])[0].error,/校验.*未扣/);
});

test('3D HTML stays in 3D through import, export, task display, edits and generation',async()=>{
  const html='<!doctype html><html><body><script>const root = new THREE.Group()</script></body></html>';
  const project=await prepareSceneSource('\x60\x60\x60html\n'+html+'\n\x60\x60\x60');
  assert.equal(project.mode,'html');
  assert.equal(project.html,html);
  const draft={...newProject('3d','网页场景',project),prompt:content};
  assert.deepEqual(importFile('3d',exportFile('3d',draft)).project,project);
  const offline=offlinePage(draft.title,project,'<script>demo()</script>','3d');
  assert.deepEqual(restoreProject(offline,'3d'),project);
  assert.deepEqual(await prepareSceneSource(offline),project);
  assert.throws(()=>restoreProject(offline,'game'));
  assert.throws(()=>checkProject('3d',{...project,files:[]}));
  assert.equal(projectWorks('3d',[draft])[0].format,'HTML 场景');
  const [description]=await countTokens(model,[content]);
  const fresh=await prepareStudioRequest({...options,demo:true},draft);
  assert.deepEqual(fresh.body.studio,{kind:'3d',format:'html'});
  assert.equal(fresh.body.web_search,'auto');
  assert.equal(fresh.size,description+rates.scene.input_overhead+rates.search_bound);
  const resumed=await prepareStudioRequest(options,{...draft,modify:true,checkpoint:'<html><body>'});
  assert.deepEqual(resumed.body.studio,{kind:'3d',format:'html',base:project,continuation:'<html><body>'});
  assert.equal(resumed.body.web_search,undefined);
  assert.deepEqual(await prepareSceneSource('const t=THREE;scene.add(new t.Group());'),sourceProject('3d','const t=THREE;scene.add(new t.Group());'));
});
