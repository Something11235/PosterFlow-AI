import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from 'acorn';
import {normalizeSceneHtml} from '../src/lib/spatial/sceneHtml.js';

const page=content=>'<!doctype html>\r\n<html lang="zh"><head><title>外部场景</title></head>\r\n<body>'+content+'</body></html>';
const moduleTag=content=>'<script type="module">'+content+'</script>';
const core='https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
const controls='https://unpkg.com/three@0.170.0/examples/jsm/controls/OrbitControls.js';

test('plain HTML and code-shaped text remain byte-for-byte intact, without evaluating inline scripts',async()=>{
  const source=page('<!-- <script src="unknown.js"></script> -->'+
    '<template><script src="unknown.js"></script></template>'+
    '<script>globalThis.__htmlSceneProbe=1; const html = "<script src=bad.js>";</script>'+
    '<script type="application/json">{"src":"'+core+'"}</script>'+
    moduleTag('const message = "import T from \'three\'"; // import "other.js"\r\nexport const id=1;'));
  assert.equal(await normalizeSceneHtml(source),source);
  assert.equal(globalThis.__htmlSceneProbe,undefined);
});

test('known classic CDN tags are removed completely without activating their ignored text or fetching resources',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',()=>{calls++;throw new Error('unexpected network access');});
  const local='<script>const app=new THREE.Scene(); const orbit=THREE.OrbitControls;</script>';
  for(const url of ['https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.159.0/three.min.js',
    '//cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js',
    'https://unpkg.com/three@0.160.0/build/three.min.js?module','https://threejs.org/build/three.module.min.js',
    'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r150/examples/jsm/controls/OrbitControls.js',
    'https://esm.sh/three@0.170.0',core,controls]){
    const tag='<SCRIPT defer crossorigin="anonymous" SRC="'+url+'">shouldNeverRun();</SCRIPT>';
    assert.equal(await normalizeSceneHtml(page(tag+local)),page(local));
  }
  assert.equal(calls,0);
});

test('only real module imports are converted, preserving aliases, module scope, source order and literals',async()=>{
  const code='const scene=new T.Scene();\nimport * as T from "three";\n'+
    'import {Group, Mesh as M} from "'+core+'";\n'+
    'import { OrbitControls as Orbit } from "three/addons/controls/OrbitControls.js";\n'+
    'const str="import T from \'unknown.js\'";\n'+
    'scene.add(new Group(),new M()); export default scene;';
  const result=await normalizeSceneHtml(page(moduleTag(code)));
  const body=result.split('<script type="module">')[1].split('</script>')[0];
  assert.ok(body.startsWith('const T=window.THREE;'));
  assert.ok(body.includes('const Group=window.THREE.Group; const M=window.THREE.Mesh;'));
  assert.ok(body.includes('const Orbit=window.OrbitControls;'));
  assert.ok(body.includes('const str="import T from \'unknown.js\'";'));
  assert.ok(body.includes('scene.add(new Group(),new M()); export default scene;'));
  assert.equal(body.split('\n').length,code.split('\n').length);
  assert.doesNotThrow(()=>parse(body,{ecmaVersion:'latest',sourceType:'module'}));
  assert.equal(await normalizeSceneHtml(result),result);
});

test('a simple import map resolves exact keys and addon prefixes before local replacements',async()=>{
  const map='<script type="importmap">'+JSON.stringify({imports:{
    three:core,'three/addons/':'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/',orbit:controls
  }})+'</script>';
  const source=map+moduleTag('import T from "three"; import OC from "orbit"; import {OrbitControls} from "three/addons/controls/OrbitControls.js";')+
    moduleTag('import * as Controls from "three/examples/jsm/controls/OrbitControls.js"; import "three";');
  const result=await normalizeSceneHtml(page(source));
  assert.doesNotMatch(result,/importmap|https:|import "/);
  assert.match(result,/const T=window\.THREE; const OC=window\.OrbitControls; const OrbitControls=window\.OrbitControls;/);
  assert.match(result,/const Controls=\{OrbitControls:window\.OrbitControls\};/);
  assert.equal(result.match(/<script type="module">/g).length,2);
});

test('unavailable dependencies fail locally, including spoofed CDN hostnames, remaps and unsupported addons',async()=>{
  for(const url of ['app.js','https://evil.test/three.min.js','https://cdn.jsdelivr.net.evil.test/npm/three',
    'https://cdn.jsdelivr.net/npm/three-custom/build/three.js','https://unpkg.com/three/examples/jsm/loaders/GLTFLoader.js',
    'https://threejs.org@evil.test/build/three.js','https://unpkg.com/https://threejs.org/build/three.js',
    'data:text/javascript,alert(1)']){
    await assert.rejects(normalizeSceneHtml(page('<script src="'+url+'"></script>')),/离线/);
    await assert.rejects(normalizeSceneHtml(page(moduleTag('import X from "'+url+'";'))),/离线/);
  }
  const badMap='<script type="importmap">{"imports":{"three":"https://evil.test/core.js"}}</script>';
  await assert.rejects(normalizeSceneHtml(page(badMap+moduleTag('import * as T from "three";'))),/离线/);
  await assert.rejects(normalizeSceneHtml(page('<script type="importmap">{oops}</script>')),/JSON/);
  await assert.rejects(normalizeSceneHtml(page(moduleTag('import "three"; const x = ;'))),/第 1 行/);
  await assert.rejects(normalizeSceneHtml(page(moduleTag('export * from "./remote.js"'))),/离线/);
  await assert.rejects(normalizeSceneHtml(page(moduleTag('async function setup(){await import("https://other.test/a.js")}'))),/动态加载/);
  await assert.rejects(normalizeSceneHtml(page('<svg><script href="./unknown.js"></script></svg>')),/unknown\.js/);
});
