// This file is compiled into a standalone script for the opaque preview frame.
// It is never imported into the application's JavaScript environment.
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';

// Standalone pages own their canvas, camera and animation loop. Expose
// the bundled library only inside their isolated document, without a CDN.
window.installSceneLibraries = () => {
  window.THREE={...THREE,OrbitControls};
  window.OrbitControls=OrbitControls;
};

window.startScene = build => {
  const scene=new THREE.Scene();
  scene.background=new THREE.Color(0x101c30);
  const camera=new THREE.PerspectiveCamera(45,1,0.05,2000);
  camera.position.set(7,5,9);
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;
  controls.update();
  const key=new THREE.DirectionalLight(0xfff3dd,2);
  key.position.set(5,9,6);
  scene.add(new THREE.HemisphereLight(0xddeeff,0x9d879b,1.6),key);
  function fit(){
    const width=Math.max(1,innerWidth),height=Math.max(1,innerHeight);
    renderer.setSize(width,height,false);
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
  }
  fit();
  const callbacks=[];
  build(THREE,scene,camera,renderer,controls,callback=>callbacks.push(callback));
  controls.update();
  controls.saveState();
  let elapsed=0,last=performance.now();
  function frame(now) {
    const dt=Math.min(.1,(now-last)/1000);
    last=now;
    elapsed+=dt;
    for(const fn of callbacks)fn(elapsed,dt);
    controls.update();
    renderer.render(scene,camera);
    requestAnimationFrame(frame);
  }
  addEventListener('resize',fit);
  renderer.domElement.addEventListener('webglcontextlost',()=>{throw new Error('图形上下文已丢失，请重新运行。');});
  window.sceneCommands={
    reset:()=>controls.reset(),
    glb:async()=>{
      const objects=scene.children.filter(o=>!o.isCamera && !o.isLight && o.visible);
      if(!objects.length)throw new Error('场景中没有可导出的物体。');
      return new GLTFExporter().parseAsync(objects,{binary:true,onlyVisible:true});
    },
  };
  frame(last);
};
