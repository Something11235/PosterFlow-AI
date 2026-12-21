import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {blenderContext} from '../src/lib/spatial/blender.js';
import {checkFreeProject,isFree,sourceLimit,sourceOf,sourceProject} from '../src/lib/spatial/free.js';
import {blankProject,checkProject,exportFile,importFile,newProject} from '../src/lib/spatial/projects.js';
import {frameSandbox,framePermissions,offlinePage,previewPage,restoreSource} from '../src/lib/spatial/previewPage.js';

const html='<html><body><button>点亮</button><script type="module">document.querySelector("button").onclick=e=>e.target.textContent="✨"</script></body></html>';
const code='// 标题：星体\nconst planet=new THREE.Group(); scene.add(planet); animate(t=>planet.rotation.y=t);';

test('Free and inspiration workspaces can each start empty and reopen the original type',()=>{
  for(const [kind,source] of [['3d',code],['game',html]]){
    const empty=blankProject(kind,true).project;
    assert.ok(isFree(empty));
    assert.equal(sourceOf(empty),'');
    assert.throws(()=>checkProject(kind,empty));
    assert.equal(checkProject(kind,empty,true),empty);
    const demo=blankProject(kind);
    assert.ok(!isFree(demo.project));
    assert.deepEqual(importFile(kind,exportFile(kind,demo)).project,demo.project);
    const draft=newProject(kind,'新作',sourceProject(kind,source));
    draft.prompt='私有描述';
    const json=exportFile(kind,draft);
    assert.ok(!json.includes(draft.prompt));
    const copy=importFile(kind,json);
    assert.deepEqual(copy.project,draft.project);
    assert.equal(copy.modify,true);
    assert.notEqual(copy.id,draft.id);
    if(kind==='game')assert.equal(checkProject('3d',draft.project),draft.project);
    else assert.throws(()=>checkProject('game',draft.project));
    assert.throws(()=>checkProject(kind,{...draft.project,other:1}));
  }
});

test('Catch truncated or non-self-contained game scripts and invalid scene documents',()=>{
  const game=source=>checkFreeProject('game',sourceProject('game',source));
  const scene=source=>checkFreeProject('3d',sourceProject('3d',source));
  for(const bad of [html.slice(0,-8),html.replace('module','application/json'),
    '<html><body><script> </script></body></html>',html.replace('</body>','<script src="lib.js"></script></body>')])
    assert.throws(()=>game(bad));
  for(const bad of [code.replace('scene.add','group.add'),code+'</script>',"import x from 'lib';\n"+code,code+'\0'])
    assert.throws(()=>scene(bad));
  const maximum=code+'\n//'+'"'.repeat(sourceLimit-Buffer.byteLength(code)-3);
  assert.equal(sourceOf(scene(maximum)),maximum);
  const file=exportFile('3d',newProject('3d','最大场景',scene(maximum)));
  assert.equal(importFile('3d',file).project.code,maximum);
  assert.throws(()=>importFile('3d','字'.repeat(sourceLimit+1)),/3 MiB/);
  assert.throws(()=>scene(maximum.slice(0,-1)+'图'));
  assert.doesNotMatch(blenderContext(scene(code),true),/planet/);
});

test('HTML preview and offline download stay sandboxed, even with special characters in titles and scripts',async()=>{
  const game=sourceProject('game',html);
  const page=await previewPage(game);
  assert.equal(frameSandbox,'allow-scripts');
  assert.match(framePermissions,/camera 'none'/);
  for(const policy of ['Content-Security-Policy',"default-src 'none'","connect-src 'none'","frame-src 'none'","form-action 'none'"])
    assert.ok(page.indexOf(policy)>=0 && page.indexOf(policy)<page.indexOf('<script>'));
  const saved=offlinePage('"><script>throw 1</script>&',game,page);
  assert.ok(!saved.includes('<script'));
  assert.match(saved,/sandbox="allow-scripts"/);
  assert.equal(restoreSource(saved,'game'),html);
  assert.equal(restoreSource(html,'game'),html);
  assert.throws(()=>restoreSource(saved,'3d'));
  const scene=sourceProject('3d',code);
  assert.equal(restoreSource(offlinePage('星体',scene,'<script>'+code+'</script>'),'3d'),code);
});

test('The original tower defense game opens as editable HTML without the level engine',async()=>{
  const source=readFileSync(new URL('../src/lib/spatial/tide-defense.html',import.meta.url),'utf8');
  const game=checkProject('game',sourceProject('game',source));
  assert.match(await previewPage(game),/潮汐守塔/);
});

test('The kinetic clock is a standalone editable Three.js scene',()=>{
  const source=readFileSync(new URL('../src/lib/spatial/orbital-clock.js',import.meta.url),'utf8');
  const scene=checkProject('3d',sourceProject('3d',source));
  assert.match(scene.code,/animate\(/);
});
