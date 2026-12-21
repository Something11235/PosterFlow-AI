import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectSceneDraft} from '../src/lib/spatial/draftCheck.js';
import {sourceLimit} from '../src/lib/spatial/source.js';

const scene='const root = new THREE.Group();\nscene.add(root);';
function rejected(source) {
  const result=inspectSceneDraft(source);
  assert.equal(result.ok,false);
  assert.equal('code' in result,false);
  assert.match(result.message,/[\u4e00-\u9fff]/);
  return result;
}

test('legacy scene checkpoints need no end marker, and the original code and whitespace survive recovery',()=>{
  const header='// 标题：旧场景\r\n'+scene+'\r\n// ';
  const source=header.padEnd(71281,' ');
  for(const code of [source,source+'\r\n// END_SCENE\r\n',scene+'\nreturn;',scene+'\nanimate((t)=>{root.rotation.y=t;});']){
    const result=inspectSceneDraft(code);
    assert.equal(result.ok,true,result.message);
    assert.equal(result.code,code);
  }
});

test('the parser never invokes the scene or callbacks, even when syntax is valid',()=>{
  const key='__posterflowDraftProbe';
  assert.equal(globalThis[key],undefined);
  const result=inspectSceneDraft(scene+'\nglobalThis.'+key+'=1; throw new Error("不应执行");');
  assert.equal(result.ok,true);
  assert.equal(globalThis[key],undefined);
});

test('strict-mode failures use one-based locations relative to the original source, not the wrapper',()=>{
  const duplicate=rejected('// 旧稿\r\nconst scene = new THREE.Scene();\r\nscene.add(new THREE.Group());');
  assert.deepEqual([duplicate.line,duplicate.column],[2,7]);
  const incomplete=rejected(scene+'\nconst value =');
  assert.deepEqual([incomplete.line,incomplete.column],[3,'const value ='.length+1]);
  for(const tail of ['if(true){','with(root){}','const label="半截','/* 未完成','const wrong=;']){
    const issue=rejected(scene+'\n'+tail);
    assert.equal(issue.line,3);
    assert.ok(issue.column>=1 && issue.column<=tail.length+1);
  }
});

test('a syntactically valid early exit from the enclosing function is rejected',()=>{
  for(const escape of ['\n}); window.startScene(function(){','\n}, function(){','\n}); (()=>{']){
    assert.match(rejected(scene+escape).message,/提前结束/);
  }
  assert.equal(inspectSceneDraft(scene+'\nconst braces = "});"; // });').ok,true);
});

test('a 71,281-character legacy draft accepts a used direct THREE alias and multiple additions',()=>{
  const code=('// 标题：旧场景\nconst T=THREE,PI=Math.PI,TAU=2*PI;\n'+
    'const world=new T.Group();\n'+'world.add(new T.Group());\n'.repeat(2700)+
    'scene.add(world, new T.Group());\n// ').padEnd(71281,' ');
  assert.equal(code.length,71281);
  for(const source of [code,'let T = THREE; scene.add(new T.Group());','var Lib = THREE;scene.add(new Lib.Group());']){
    const result=inspectSceneDraft(source);
    assert.equal(result.ok,true,result.message);
    assert.equal(result.code,source);
  }
});

test('only real THREE references and scene.add calls count, including when an alias is declared',()=>{
  for(const source of ['// THREE.Group(); scene.add(root);','const text="THREE.Group();scene.add(root);";',
    'const root=new x.THREE.Group(); x.scene.add(root);','const fake = new THREE.Group(); scene.add;',
    'const T=THREE; scene.add(world); // T.Group()', 'const T=THREE;scene.add(new other.T.Group());',
    'const T=THREE; const text="T.Group()"; scene.add(world);', 'const T=THREE; scene.add(new T());',
    'const T=THREE; const X=T; scene.add(new X.Group());','// const T=THREE;\nscene.add(new T.Group());']){
    rejected(source);
  }
  assert.match(rejected('const T=THREE; scene.add(world);').message,/THREE\.Group/);
  assert.match(rejected('const T=THREE;const world=new T.Group();').message,/scene\.add/);
  assert.match(rejected('const T=THREE;const s=scene;s.add(new T.Group());').message,/scene\.add/);
  for(const arg of ['new T.BoxGeometry()','new T.MeshBasicMaterial()','new T.Vector3()'])
    assert.match(rejected('const T=THREE;scene.add('+arg+');').message,/物体组/);
  assert.match(rejected('const base=scene; base.add(new THREE.Group());').message,/scene\.add/);
  for(const arg of ['', 'scene', 'null', 'undefined', '1', '{}', '[root]', 'new THREE.BoxGeometry()', 'new THREE.MeshStandardMaterial()'])
    rejected('const root = new THREE.Group();scene.add('+arg+');');
  rejected(scene+'\nTHREE();');
  rejected(scene+'\nnew scene.add(root);');
  assert.equal(inspectSceneDraft('const list=[new THREE.Group()];scene.add(...list);').ok,true);
});

test('blank, oversize, HTML, module, malformed, deeply nested and structurally invalid drafts fail closed',()=>{
  for(const input of [undefined,null,{},true,0,'',' \n\t','{"edits":[{"before":"x","after":"y"}]}',
    scene+'\n// <script>',scene+'\nimport "module";',scene+'\nvoid import("module");',scene+'\nexport {};',
    scene+'\n//\u0001',scene+'\n// '+'海'.repeat(Math.ceil(sourceLimit/3)),scene+'\n'+'('.repeat(30000)]){
    rejected(input);
  }
  // Acorn accepts comments between tokens, but normal scene import rejects them.
  rejected('const root = new THREE.Group(); scene /* note */.add(root);');
});
