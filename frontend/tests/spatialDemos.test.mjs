import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {examples, exampleProject, exampleId, inFreeWorkspace, editDraft, inspirationDemo, isSiteDemo, siteDemos} from '../src/lib/spatial/demos.js';
import {sourceProject} from '../src/lib/spatial/free.js';
import {exportFile, importFile, newProject} from '../src/lib/spatial/projects.js';

for (const kind of ['game','3d']) {
  const game=kind==='game';
  const {id,title}=siteDemos[kind].find(row=>game?row.idea?.mode==='html':row.idea?.scene==='orbital-clock');
  const file=game?'tide-defense.html':'orbital-clock.js';
  const source=readFileSync(new URL('../src/lib/spatial/'+file,import.meta.url),'utf8');
  const free={...newProject(kind,title,sourceProject(kind,source)),id,modify:true};
  const original=inspirationDemo(kind);

  test(kind+' has stable built-in project IDs independent of old projects, imports and names',()=>{
    assert.equal(inspirationDemo(kind).id,original.id);
    assert.notEqual(original.id,free.id);
    for(const demo of [original,free]){
      assert.ok(isSiteDemo(kind,demo.id));
      const existing=newProject(kind,demo.title,demo.project);
      const imported=importFile(kind,exportFile(kind,demo));
      for(const personal of [existing,imported]){
        assert.equal(personal.title,demo.title);
        assert.ok(!isSiteDemo(kind,personal.id));
        assert.equal(editDraft(kind,personal,{prompt:'我的想法'}).id,personal.id);
      }
    }
  });

  test(kind+' forks a built-in on the first actual edit, preserving the original',()=>{
    for(const demo of [original,free]){
      const snapshot=structuredClone(demo);
      const data=demo===free?sourceProject(kind,source+'\n'):
        {...demo.project,...(game?{speed:1.1}:{light:1.2})};
      assert.equal(editDraft(kind,demo,{title:demo.title}),demo);
      assert.equal(editDraft(kind,demo,{project:structuredClone(demo.project)}),demo);
      assert.equal(editDraft(kind,demo,{modify:!demo.modify}).id,demo.id);
      for(const values of [{project:data},{title:'新作品'},{prompt:'画面更明亮一些'}]){
        const copy=editDraft(kind,demo,values);
        assert.ok(!isSiteDemo(kind,copy.id));
        assert.equal(copy.title,values.title || demo.title+' · 副本');
        assert.equal(editDraft(kind,copy,{prompt:'更改颜色'}).id,copy.id);
        assert.deepEqual(demo,snapshot);
      }
    }
  });
}

test('all eight cards have a distinct, protected project and an editable prompt',async()=>{
  const ids=new Set();
  for(const [kind,items] of Object.entries(examples)){
    assert.equal(items.length,4);
    for(const idea of items){
      assert.ok(idea.prompt.length>=1200 && idea.prompt.length<=6000,idea.title);
      const id=exampleId(idea);
      assert.ok(isSiteDemo(kind,id));
      ids.add(id);
      let draft;
      if(idea.scene || idea.mode==='html'){
        const file=idea.scene?idea.scene+'.js':'tide-defense.html';
        const source=readFileSync(new URL('../src/lib/spatial/'+file,import.meta.url),'utf8');
        draft={...newProject(kind,idea.title,sourceProject(kind,source)),demo:true,id};
      }else{
        draft=await exampleProject(kind,idea);
        assert.equal(draft.project.mode,idea.mode);
        assert.equal(draft.prompt,idea.prompt);
      }
      assert.equal(inFreeWorkspace(draft),false);
      const copy=editDraft(kind,draft,{pending:'test-request'});
      assert.notEqual(copy.id,id);
      assert.equal(inFreeWorkspace(copy),false);
      assert.equal(draft.pending,undefined);
    }
  }
  assert.equal(ids.size,8);
});
