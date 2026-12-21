import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {examples, exampleProject, exampleId, inFreeWorkspace, editDraft, inspirationDemo, isSiteDemo, siteDemos, restoreDemos} from '../src/lib/spatial/demos.js';
import {sharedProjectPrompt} from '../src/lib/spatial/sharedPrompts.js';
import {sampleScene} from '../src/lib/spatial/samples.js';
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

test('the moon market leads the gallery without changing the default scene',()=>{
  const first=siteDemos['3d'][0];
  const {idea}=first;
  assert.equal(idea.reference.href,'https://gallery.arenaofbias.icu/#/q-bcda40ebd39259ef');
  const post={kind:'3d',title:idea.title,media_url:idea.preview};
  assert.equal(sharedProjectPrompt(post),idea.prompt);
  assert.equal(sharedProjectPrompt({...post,media_url:'other'}),'');
  assert.equal(sharedProjectPrompt({kind:'game',prompt:'自己的玩法'}),'自己的玩法');
  const saved=[{id:first.id,prompt:'旧示例'},{id:'private',prompt:'已修改'}];
  const restored=restoreDemos('3d',saved);
  assert.equal(restored[0].prompt,idea.prompt);
  assert.equal(restored[1],saved[1]);
  assert.equal(first.id,'demo:moon-market');
  assert.equal(first.title,'月灯便利店');
  assert.ok(first.idea.cover.endsWith('/covers/moon-market.webp'));
  assert.equal(first.idea.preview,'/assets/demo-covers/moon-market-preview.webp');
  assert.equal(inspirationDemo('3d').id,'demo:beacon');
});

test('the lighthouse card and library open the same editable scene, including on old installs',async()=>{
  const beacon=siteDemos['3d'].find(row=>row.idea.scene==='beacon');
  assert.equal(beacon.id,'demo:beacon');
  const draft=await exampleProject('3d',beacon.idea);
  assert.deepEqual(draft.project,sampleScene('beacon'));
  assert.equal(draft.project.objects.length,20);
  assert.equal(draft.prompt,inspirationDemo('3d').prompt);
  const old={...draft,prompt:'',modify:false};
  const copy={...old,id:crypto.randomUUID()};
  const rows=restoreDemos('3d',[old,copy]);
  assert.equal(rows[0].prompt,beacon.idea.prompt);
  assert.equal(rows[1],copy);
});

test('the platform demo has one entry and preserves the most recent position and personal copies',()=>{
  const current=inspirationDemo('game');
  assert.equal(current.id,'demo:game-platform');
  assert.equal(current.title,'云海跳跃');
  assert.equal(siteDemos.game[0].id,current.id);
  assert.equal(siteDemos.game.filter(row=>row.idea.mode==='platform').length,1);
  const old={...current,id:'demo:platform',title:'流光山谷',updated:10,prompt:''};
  const copy={...old,id:crypto.randomUUID(),prompt:'我的关卡'};
  const rows=restoreDemos('game',[old,copy,current]);
  assert.deepEqual(rows,[{...current,updated:10},copy]);
  assert.deepEqual(restoreDemos('game',[copy,current,old]),[copy,current]);
  assert.deepEqual(restoreDemos('game',[old]),[rows[0]]);
});

test('all ten cards have a distinct, protected project and an editable prompt',async()=>{
  const ids=new Set();
  for(const [kind,items] of Object.entries(examples)){
    assert.equal(items.length,kind==='3d'?6:4);
    assert.deepEqual(siteDemos[kind].map(row=>row.idea),items);
    for(const idea of items){
      assert.ok(idea.prompt.length>=(idea.scene==='moon-market'?800:1200) && idea.prompt.length<=6000,idea.title);
      const id=exampleId(idea);
      assert.ok(isSiteDemo(kind,id));
      ids.add(id);
      let draft;
      if((idea.scene && idea.scene!=='beacon') || idea.mode==='html'){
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
  assert.equal(ids.size,10);
});
