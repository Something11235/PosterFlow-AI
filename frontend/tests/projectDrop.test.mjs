import test from 'node:test';
import assert from 'node:assert/strict';
import {projectFileDrag,singleProjectFile} from '../src/lib/useProjectDrop.js';
import {readProjectFile} from '../src/components/spatial/readProjectFile.js';
import {blankProject,exportFile} from '../src/lib/spatial/projects.js';
import {projectJsonLimit,projectPageLimit} from '../src/lib/spatial/source.js';

test('project drop recognizes protected file transfers and leaves image attachments and text to the editor',()=>{
  assert.equal(projectFileDrag({types:['text/plain']}),false);
  assert.equal(projectFileDrag({types:['Files'],items:[],files:[]}),true);
  const image={types:['Files'],items:[{kind:'file',type:'image/png'}]};
  assert.equal(projectFileDrag(image,true),false);
  assert.equal(projectFileDrag(image),true);
  assert.equal(projectFileDrag({files:[new File(['x'],'photo.JPG')]},true),false);
  const file=new File(['{}'],'scene.json');
  assert.equal(projectFileDrag({files:[file]},true),true);
  assert.equal(singleProjectFile([file]),file);
  assert.throws(()=>singleProjectFile([]),/未读取到文件/);
  assert.throws(()=>singleProjectFile([file,file]),/只拖入一个/);
});

test('3D imports make a separate project and never run a dropped script or page',async()=>{
  const original=blankProject('3d');
  const read=(text,name)=>readProjectFile('3d',new File([text],name));
  const copy=await read(exportFile('3d',original),'场景.JSON');
  assert.notEqual(copy.id,original.id);
  assert.deepEqual(copy.project,original.project);
  const code='const t=THREE;scene.add(new t.Group());';
  const script=await read(code,'星海.js');
  assert.equal(script.title,'星海');
  assert.equal(script.project.code,code);
  const page='<!doctype html><html><body><script>throw new Error("preview only")</script></body></html>';
  for(const ext of ['html','HTM']){
    const html=await read(page,'网页.'+ext);
    assert.equal(html.project.mode,'html');
    assert.equal(html.project.html,page);
  }
});

test('drop and picker reject malformed, wrong-kind, unsupported and oversized scenes before opening a project',async()=>{
  const read=(text,name)=>readProjectFile('3d',new File([text],name));
  await assert.rejects(read('{','坏文件.json'),/文件格式无效/);
  await assert.rejects(read(exportFile('game',blankProject('game')),'游戏.json'),/3D 创作/);
  await assert.rejects(read('data','模型.glb'),/请选择 JSON/);
  await assert.rejects(readProjectFile('3d',{name:'x.json',size:projectJsonLimit+1}),/3 MiB/);
  await assert.rejects(readProjectFile('3d',{name:'x.js',size:projectPageLimit+1}),/16 MiB/);
});
