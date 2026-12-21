import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sceneIdeas,gameIdeas} from '../src/lib/spatial/ideas.js';
import {blenderContext,blenderHistoryKey,downloadGlb} from '../src/lib/spatial/blender.js';
import {prepareContext,chatBudget} from '../src/lib/aiChat.js';
import {SHAPES,object3d,checkScene} from '../src/lib/spatial/scene.js';
import {buildPart,disposeMeshes} from '../src/lib/spatial/geometry.js';
import {PREFABS} from '../src/lib/spatial/models.js';
import {SCENES,sampleScene} from '../src/lib/spatial/samples.js';
import {checkGame,gameProject,isBlankGame,paintCells} from '../src/lib/spatial/game.js';
import {createRun,advanceRun} from '../src/lib/spatial/play.js';
import {blankProject,newProject,exportFile,importFile} from '../src/lib/spatial/projects.js';
import {studioAttachment,studioContent} from '../src/lib/spatial/projects.js';

test('studio treats saved pages, logs and source as named reference text and never truncates silently',async()=>{
  const file=(name,content)=>new File([content],name);
  const docs=await Promise.all([file('a.html','<title>随机标题</title>'),file('b.log','ref-log-end'),file('c.gd','pass')].map(f=>studioAttachment(f)));
  const text=studioContent('修复',[...docs,{name:'a.png',image:'data:image/jpeg;base64,secret'}]);
  assert.match(text,/修复.*a.html.*随机标题.*b.log.*ref-log-end.*c.gd.*pass/s);
  assert.doesNotMatch(text,/secret/);
  await assert.rejects(studioAttachment(file('demo.js','中中'),5),/过长/);
  await assert.rejects(studioAttachment(file('demo.glb','123')),/格式/);
  await assert.rejects(studioAttachment(file('demo.txt','a\0b')),/有效文本/);
});

test('Blender chat only describes visible parts in this turn and budgets the summary',async()=>{
  const scene=sampleScene('beacon');
  scene.objects[0].name='可见部件测试';
  scene.objects[1].name='隐藏部件测试';
  scene.objects[1].hidden=true;
  const context=blenderContext(scene,true);
  assert.match(context,/可见部件测试/);
  assert.doesNotMatch(context,/隐藏部件测试/);
  const question={text:'帮我设置相机',format:'py',context};
  const request=await prepareContext([],{...question,files:[{name:'demo.md',text:' red'.repeat(chatBudget)}]});
  assert.ok(request.files[0].partial);
  assert.ok(request.tokens<=chatBudget);
  assert.match(request.messages[0].content,/<<<file:/);
  assert.match(request.messages[0].content,/可见部件测试/);
  const followup=await prepareContext([{...question,reply:'操作说明'}],{text:'怎样布光',context:blenderContext(scene,false)});
  assert.doesNotMatch(JSON.stringify(followup.messages),/可见部件测试/);
  assert.match(followup.messages.at(-1).content,/Blender AI 助手/);
  assert.notEqual(blenderHistoryKey('a','p'),blenderHistoryKey('b','p'));
  assert.notEqual(blenderHistoryKey('a','p'),blenderHistoryKey('a','q'));
});

test('Blender export rejects invisible scenes before loading the renderer',async()=>{
  const project=sampleScene('beacon');
  for(const part of project.objects) part.hidden=true;
  await assert.rejects(downloadGlb({project}),/可见部件/);
  assert.doesNotMatch(blenderContext(project,true),/望潮灯塔/);
});

test('studio suggestions have complete prompts and self-contained local artwork',()=>{
  const all=[...sceneIdeas,...gameIdeas];
  assert.equal(new Set(all.map(idea=>idea.title)).size,all.length);
  for (const {cover,prompt} of all) {
    assert.ok(prompt.trim() && prompt.length<=6000);
    assert.equal(readFileSync(new URL(cover)).toString('ascii',8,12),'WEBP');
  }
  assert.ok(sceneIdeas.length>=3);
  for (const {scene,title,description,prompt,cover,preview} of sceneIdeas) {
    assert.ok(description);
    assert.doesNotMatch(prompt,/https?:\/\//);
    if(scene==='moon-market'){
      assert.ok(prompt.startsWith('请参考上传的图片制作一个雨夜便利店街角小场景'));
      assert.equal(prompt.split('\n').length,5);
      assert.ok(prompt.endsWith('街角、小巧精致的核心特征。'));
    }else{
      assert.ok(prompt.startsWith('《'+title+'》'));
      assert.ok((prompt.match(/^【.+】$/gm)||[]).length>=4);
    }
    assert.notEqual(cover,preview);
    const full=readFileSync(preview.startsWith('/assets/demo-covers/')
      ? new URL('../public'+preview,import.meta.url) : new URL(preview));
    assert.equal(full.toString('ascii',8,12),'WEBP');
    assert.ok(full.length>readFileSync(new URL(cover)).length);
  }
});

test('every available 3D part produces a nonempty mesh with finite coordinates',()=>{
  for(const kind of Object.keys(SHAPES)){
    const part=object3d(kind);
    checkScene({version:1,world:'mist',objects:[part],light:1});
    const model=buildPart(part,PREFABS);
    assert.ok(model.children.length>0,kind);
    model.traverse(node=>{
      if(node.isMesh){
        assert.ok(node.geometry.attributes.position.count>0,kind);
        assert.ok(node.geometry.attributes.position.array.every(Number.isFinite),kind);
      }
    });
    disposeMeshes(model);
  }
});

test('project export is portable and omits private material and recovery IDs',()=>{
  for(const [kind,project] of [...SCENES.map(s=>['3d',sampleScene(s.key)]),['game',gameProject()]]){
    const source='ab243520-aab1-4a7d-b6d0-120357c98811';
    const draft={...newProject(kind,'项目',project,source),owner:'owner',prompt:'用户输入',pending:'recover',reference:'private'};
    const file=exportFile(kind,draft);
    assert.doesNotMatch(file,/owner|用户输入|recover|private/);
    const copy=importFile(kind,file);
    assert.notEqual(copy.id,draft.id);
    assert.equal(copy.source,source);
    assert.deepEqual(copy.project,project);
    assert.throws(()=>importFile(kind==='3d'?'game':'3d',file));
  }
});

test('hidden, empty and malformed scenes cannot be shared as valid works',()=>{
  const scene=sampleScene('beacon');
  const empty={...scene,objects:[]};
  assert.throws(()=>checkScene(empty));
  assert.equal(checkScene(empty,true),empty);
  assert.throws(()=>checkScene({...scene,objects:scene.objects.map(o=>({...o,hidden:true}))}));
  assert.throws(()=>checkScene({...scene,objects:Array(24).fill(object3d('cliff'))}));
  for(const invalid of [{code:'x'},{kind:'unknown'},{position:[0,Infinity,1]}, {color:'red'},{scale:[1,0,1]},
    {name:'x\ny'},{name:'<x>'},{kind:'tube',points:[[0,0,0],[0,0,0]]},{kind:'extrude',points:[[0,0],[0,1],[0,2]]}]){
    assert.throws(()=>checkScene({...scene,objects:[{...object3d('box'),...invalid}]}));
  }
});

test('new games start empty and remain independent from the playable welcome demo',()=>{
  const demo=gameProject();
  const draft=blankProject('game');
  assert.equal(draft.prompt,'');
  assert.equal(draft.modify,false);
  assert.equal(draft.project.map.join(''),'.'.repeat(240));
  assert.equal(isBlankGame(demo),false);
  assert.notEqual(draft.id,blankProject('game').id);
  const copy=importFile('game',exportFile('game',draft));
  assert.ok(isBlankGame(copy.project));
  const ground=paintCells(copy.project,'#',220,239);
  assert.equal(isBlankGame(ground),false);
  const level=paintCells(paintCells(ground,'P',201,201),'E',218,218);
  assert.equal(checkGame(level),level);
  assert.ok(isBlankGame(draft.project));
  assert.ok(isBlankGame(copy.project));
  assert.deepEqual(checkGame(demo),gameProject());
});

test('all empty game modes allow drafting but cannot be played or published',()=>{
  for(const mode of ['platform','maze','breaker']){
    const blank=gameProject(mode,{blank:true});
    assert.ok(isBlankGame(checkGame(blank,true)));
    assert.throws(()=>checkGame(blank),/起点|砖块/);
    assert.equal(isBlankGame(checkGame(gameProject(mode))),false);
  }
});

test('one paint stroke interpolates fast movement, preserves the original and moves unique markers',()=>{
  const before=gameProject();
  const stroke=paintCells(before,'*',22,26);
  assert.equal(stroke.map[1].slice(2,7),'*****');
  assert.equal(before.map[1].slice(2,7),'.....');
  const moved=paintCells(stroke,'P',201,202);
  assert.equal(moved.map[10].slice(1,3),'.P');
  assert.equal(checkGame(moved),moved);
  assert.throws(()=>checkGame(paintCells(moved,'.',202,202)));
  const breaker=gameProject('breaker');
  assert.equal(paintCells(breaker,'2',160,198),breaker);
  assert.throws(()=>checkGame({...breaker,map:Array(12).fill('.'.repeat(20))}));
  const maze=gameProject('maze');
  assert.throws(()=>checkGame(paintCells(paintCells(maze,'#',22,22),'#',41,41)));
});

const dt=1/120;
function play(game){
  const state=createRun(checkGame(game));
  state.phase='playing';
  return state;
}
test('the platform starter can be beaten using only direction and double jumps',()=>{
  const game=gameProject(),state=play(game);
  function move(target,jump=-1,second=-1,start=0) {
    for(let i=0;i<204;i++){
      const dx=target-state.x;
      const x=i>=Math.round(start*120) && Math.abs(dx)>.024?Math.sign(dx):0;
      advanceRun(state,game,dt,{x,y:0,action:i===Math.round(jump*120)||i===Math.round(second*120)});
    }
  }
  move(3.5,.05,.445,.65);move(8.5,0,.39);move(6.52);move(7.5);move(9.2);
  move(13.5,0,.39);move(17.5,0,.39);move(15.55);move(18.5,0,.39,.61);
  assert.equal(state.got,6);
  assert.equal(state.phase,'won');
  assert.equal(state.lives,game.lives);
});

test('the maze starter can be completed by walking to each crystal and then the portal',()=>{
  const game=gameProject('maze'),r=play(game);
  for(const goal of ['*','*','*','E']){
    const current=Math.floor(r.y)*20+Math.floor(r.x);
    const paths=new Map([[current,[]]]);
    let path;
    for(const [id,steps] of paths){
      if(r.map[id]===goal){path=steps;break;}
      for(const n of [id+1,id-1,id+20,id-20]){
        if(paths.has(n)||!r.map[n]||'#^'.includes(r.map[n])||Math.abs(n%20-id%20)>1)continue;
        paths.set(n,[...steps,n]);
      }
    }
    assert.ok(path);
    for(const n of path){
      const dx=n%20+.5,dy=Math.floor(n/20)+.5;
      for(let t=0;t<30;t++){
        const x=Math.abs(dx-r.x)>.024?Math.sign(dx-r.x):0;
        const y=Math.abs(dy-r.y)>.024?Math.sign(dy-r.y):0;
        advanceRun(r,game,dt,{x,y});
      }
    }
  }
  assert.equal(r.phase,'won');
  assert.equal(r.lives,game.lives);
});

test('the breaker starter can clear every brick with legal paddle movement',()=>{
  const game=gameProject('breaker'),r=play(game);
  for(let i=0;i<120*game.seconds && r.phase==='playing';i++){
    const pointer=r.bx+1.16*Math.sin(i*.037);
    advanceRun(r,game,dt,{pointer,x:0,action:!r.vy});
  }
  assert.equal(r.got,r.count);
  assert.equal(r.phase,'won');
});

test('pause, timeout and restart do not corrupt game data',()=>{
  const game=gameProject(),r=createRun(game);
  const key={x:1,y:0};
  advanceRun(r,game,.05,key);
  assert.equal(r.remaining,game.seconds);
  r.phase='playing';r.elapsed=game.seconds-.001;
  advanceRun(r,game,.02,key);
  assert.equal(r.phase,'lost');
  assert.equal(createRun(game).remaining,game.seconds);
});
