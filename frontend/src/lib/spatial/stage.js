import {
  AnimationClip, AnimationMixer, QuaternionKeyframeTrack, VectorKeyframeTrack,
  Box3, Box3Helper, CanvasTexture, DirectionalLight, GridHelper, Group, HemisphereLight,
  MathUtils, OrthographicCamera, PCFShadowMap, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { buildPart, disposeMeshes, pose } from './geometry.js';
import { PREFABS } from './models.js';
import { WORLDS, xyz } from './scene.js';

const clamp = MathUtils.clamp;
const axes = { front:[0,0,1], top:[0,1,0.0001], side:[1,0,0], orbit:[0.54,0.5,1] };
const noop=()=>{};

function sky(world) {
  const [,dark,pale]=WORLDS[world];
  const canvas = document.createElement('canvas');
  canvas.width=canvas.height=512;
  const ctx=canvas.getContext('2d');
  const gradient=ctx.createRadialGradient(255,248,16,245,220,358);
  gradient.addColorStop(0,pale);
  gradient.addColorStop(1,dark);
  ctx.fillStyle=gradient;ctx.fillRect(0,0,512,512);
  const texture=new CanvasTexture(canvas);
  texture.colorSpace=SRGBColorSpace;
  return texture;
}

function modelIdentity(o) {
  return [o.kind,o.color,o.material,o.points?.flat().join(',')].join('/');
}

export function sceneGraph(objects) {
  const root=new Group();
  objects.forEach(o=>{
    const group=buildPart(o,PREFABS);
    pose(group,o);
    root.add(group);
  });
  return root;
}

// The browser and Blender receive the same four-second looping tracks.
function clip(root,objects) {
  const tracks=[];
  for (const [i,o] of objects.entries()) {
    if (!o.motion || o.motion==='still' || o.hidden) continue;
    const node=root.children[i];
    const times=Array.from({length:33},(_,j)=>j/8);
    const phase=t=>Math.PI*t/2;
    if (o.motion==='bob') {
      const values=times.flatMap(t=>[o.position[0],o.position[1]+Math.min(1,o.scale[1]*0.14)*Math.sin(phase(t)),o.position[2]]);
      tracks.push(new VectorKeyframeTrack(node.uuid+'.position',times,values));
    } else {
      const rotation=node.rotation.clone();
      const values=times.flatMap(t=>{
        node.rotation.copy(rotation);
        if (o.motion==='spin') node.rotateY(phase(t));
        else node.rotateZ(Math.sin(phase(t))*0.14);
        return node.quaternion.toArray();
      });
      node.rotation.copy(rotation);
      tracks.push(new QuaternionKeyframeTrack(node.uuid+'.quaternion',times,values));
    }
  }
  return tracks.length ? new AnimationClip('Loop',4,tracks) : null;
}

export async function exportModel(scene) {
  const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js');
  const visible=scene.objects.filter(o=>!o.hidden);
  const graph=sceneGraph(visible);
  try {
    const take=clip(graph,visible);
    const bytes=await new GLTFExporter().parseAsync(graph,{binary:true,onlyVisible:true,trs:true,animations:take?[take]:[]});
    return new Blob([bytes],{type:'model/gltf-binary'});
  } finally {disposeMeshes(graph);}
}

// Fit projected geometry, not a world-space bounding cube. This lets very
// wide islands and very tall characters occupy the same usable screen area.
function frame(root,camera,controls,axis,fill=0.81) {
  const direction = axis ? new Vector3(...axes[axis]).normalize() : camera.position.clone().sub(controls.target).normalize();
  const right = new Vector3().crossVectors(camera.up,direction).normalize();
  const up = new Vector3().crossVectors(direction,right);
  const pt = new Vector3();
  const bounds=new Box3();
  root.updateMatrixWorld(true);
  root.traverseVisible(node=>{
    const pos=node.geometry?.getAttribute('position');
    if (!pos) return;
    for(let i=0;i<pos.count;i+=3) {
      pt.fromBufferAttribute(pos,i).applyMatrix4(node.matrixWorld);
      pt.set(pt.dot(right),pt.dot(up),pt.dot(direction));
      bounds.expandByPoint(pt);
    }
  });
  if (bounds.isEmpty()) bounds.setFromCenterAndSize(new Vector3(),new Vector3(4,4,4));
  const center=bounds.getCenter(new Vector3());
  const size=bounds.getSize(new Vector3());
  const span=Math.max(size.y,size.x*camera.top/camera.right,0.05);
  controls.target.copy(right).multiplyScalar(center.x).addScaledVector(up,center.y).addScaledVector(direction,center.z);
  camera.position.copy(controls.target).addScaledVector(direction,800);
  camera.zoom=clamp(camera.top*2*fill/span,controls.minZoom,controls.maxZoom);
  camera.updateProjectionMatrix();
  controls.update();
}

export function createStage(canvas,{onSelect=noop,onChange=noop,onError=noop,onView=noop}={}) {
  const renderer=new WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const scene=new Scene(),root=new Group();
  const camera=new OrthographicCamera(-5,5,5,-5,0.01,1800);
  camera.position.set(5,4,9);
  const ambient=new HemisphereLight('#fff8fc','#a5bed7',1.55);
  const key=new DirectionalLight(0xffffff,2.25);
  key.castShadow=true;
  key.shadow.mapSize.set(1536,1536);
  key.shadow.bias=-0.00028;
  key.shadow.normalBias=0.014;
  key.shadow.radius=2.5;
  const rim=new DirectionalLight(0xffffff,1.48);
  rim.position.set(3,5,-6);
  const fill=new DirectionalLight('#f4faff',0.66);
  fill.position.set(4,1,3);
  scene.add(root,key,key.target,rim,fill,ambient);
  const controls=new OrbitControls(camera,canvas);
  controls.minZoom=0.005;controls.maxZoom=800;
  controls.zoomToCursor=true;
  const gizmo = new TransformControls(camera,canvas);
  const helper = gizmo.getHelper();
  gizmo.setSize(0.76);
  const box=new Box3Helper(new Box3(),0x8bebff);
  box.material.depthTest=false;
  box.material.transparent=true;
  box.material.opacity=0.76;
  box.renderOrder=9;
  const grid = new GridHelper(40,40,0xb1d8ff,0xadcdef);
  grid.material.transparent=true;grid.material.opacity=0.21;
  grid.visible=false;box.visible=false;
  scene.add(helper,box,grid);
  const mixer=new AnimationMixer(root);
  let take=null, playing=false;
  function stopMotion(){
    mixer.stopAllAction();
    if (take) mixer.uncacheClip(take);
    take=null;
  }
  function motion(value){
    stopMotion();
    playing=value;
    if (value && model && !gizmo.dragging) {
      take=clip(root,model.objects);
      if (take) mixer.clipAction(take).play();
    }
    renderer.shadowMap.needsUpdate=true;
    schedule();
  }
  let model,selection=-1,tool='orbit',wire=false,animating=false;
  let next=0, last=0, width=1,height=1,frameZoom=1,disposed=false,down;
  const pointer=new Vector2(),ray=new Raycaster(),handlers=new AbortController();
  function render(time) {
    next=0;
    if(disposed || document.hidden) return;
    if(animating && !gizmo.dragging) {
      const d=Math.min((time-last)/1000,0.05);
      camera.position.sub(controls.target).applyAxisAngle(camera.up,d*0.29).add(controls.target);
      controls.update();
      schedule();
    }
    if(take) {
      mixer.update(Math.min((time-last)/1000,0.05));
      renderer.shadowMap.needsUpdate=true;
      schedule();
    }
    last=time;
    if(box.visible && root.children[selection])box.box.setFromObject(root.children[selection],true);
    renderer.render(scene,camera);
    onView(Math.round(100*camera.zoom/frameZoom));
  }
  function schedule() {
    if (!next && !disposed) next=requestAnimationFrame(render);
  }
  function shadows() {
    const b=new Box3();
    for (const obj of root.children) if(obj.visible)b.expandByObject(obj);
    const center=b.getCenter(new Vector3());
    const size=Math.max(b.getSize(new Vector3()).length()*0.55,1);
    key.target.position.copy(center);
    key.position.set(-1.2,1.1,0.56).multiplyScalar(size*2).add(center);
    Object.assign(key.shadow.camera,{left:-size,right:size,top:size,bottom:-size,near:0.01,far:6*size});
    key.shadow.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate=true;
  }
  function fit(axis) {
    frame(root,camera,controls,axis,clamp(1-(width<620?134:184)/height,0.60,0.80));
    frameZoom=camera.zoom;
    schedule();
  }
  function refreshSize() {
    const parent=canvas.parentElement;
    if(!parent || !parent.clientWidth || !parent.clientHeight) return;
    width=parent.clientWidth;height=parent.clientHeight;
    camera.right=5*width/height;camera.left=-camera.right;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2,2200/Math.max(width,height)));
    renderer.setSize(width,height,false);
    if(model)fit();
  }
  function focus(index,mode) {
    selection=index;tool=mode;
    const group=root.children[index];
    box.visible=!!group?.visible;
    if(!box.visible || tool==='orbit')gizmo.detach();
    else {gizmo.attach(group);gizmo.setMode(tool);}
    schedule();
  }
  function redraw(data,reset=false) {
    stopMotion();
    const previous=model;
    if (previous?.world!==data.world) {
      scene.background?.dispose();
      scene.background=sky(data.world);
      key.color.set(WORLDS[data.world][3]);rim.color.set(WORLDS[data.world][4]);
    }
    ambient.intensity=1.25*data.light;
    key.intensity=2.88*data.light;
    rim.intensity=2.1*data.light;
    fill.intensity=0.72*data.light;
    const old=root.children.slice();
    const fresh=data.objects.map((o,i)=>{
      const group=old[i] && modelIdentity(previous.objects[i])===modelIdentity(o) ? old[i] : buildPart(o,PREFABS);
      pose(group,o);
      group.traverse(m=>{if(m.material)m.material.wireframe=wire;});
      return group;
    });
    root.clear();
    fresh.forEach(obj=>root.add(obj));
    old.forEach((obj,i)=>{if(fresh[i]!==obj)disposeMeshes(obj);});
    model=data;
    shadows();
    focus(selection,tool);
    if(!previous || reset)fit('orbit');
    if(playing)motion(true);
    schedule();
  }
  controls.addEventListener('change',schedule);
  gizmo.addEventListener('change',schedule);
  gizmo.addEventListener('objectChange',()=>{renderer.shadowMap.needsUpdate=true;});
  gizmo.addEventListener('dragging-changed',event=>{
    controls.enabled=!event.value;
    down=null;
    if(!event.value && gizmo.object && model?.objects[selection]){
      const group=gizmo.object;
      const vec=(v,min,max)=>xyz(...v.map(n=>clamp(n,min,max)));
      const values={
        position:vec(group.position.toArray(),-100,100),
        rotation:xyz(...group.rotation.toArray().slice(0,3).map(v=>MathUtils.radToDeg(v)%360)),
        scale:vec(group.scale.toArray(),0.01,40),
      };
      pose(group,{...model.objects[selection],...values});shadows();
      onChange(selection,values);
    }
  });
  const options={signal:handlers.signal};
  canvas.addEventListener('pointerdown',e=>{
    down=!gizmo.dragging && e.button===0 && e.isPrimary ? [e.clientX,e.clientY] : null;
  },options);
  canvas.addEventListener('pointercancel',()=>{down=null;},options);
  canvas.addEventListener('pointerup',e=>{
    if(!down || gizmo.dragging || Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return;
    down=null;
    const rect=canvas.getBoundingClientRect();
    pointer.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    ray.setFromCamera(pointer,camera);
    const hit=ray.intersectObjects(root.children.filter(g=>g.visible),true)[0];
    onSelect(hit?root.children.indexOf(hit.object.parent):-1);
  },options);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();onError();},options);
  document.addEventListener('visibilitychange',schedule,options);
  const observer=new ResizeObserver(refreshSize);
  observer.observe(canvas.parentElement);refreshSize();
  return {
    redraw, focus, fit, motion,
    zoom(by){camera.zoom=clamp(camera.zoom*by,controls.minZoom,controls.maxZoom);camera.updateProjectionMatrix();controls.update();schedule();},
    grid(value){grid.visible=value;schedule();},
    wire(value){wire=value;root.traverse(m=>{if(m.material)m.material.wireframe=value;});schedule();},
    rotate(value){animating=value;schedule();},
    capture(w, h) {
      const output=document.createElement('canvas');
      const ctx=output.getContext('2d');
      const copy=camera.clone();
      output.width=w;output.height=h;
      copy.right=5*w/h;copy.left=-copy.right;
      const view={target:controls.target.clone(),minZoom:controls.minZoom,maxZoom:controls.maxZoom,update(){copy.lookAt(this.target);}};
      frame(root,copy,view);
      const restore=[box.visible,grid.visible,helper.visible];
      box.visible=grid.visible=helper.visible=false;
      if(wire) root.traverse(m=>{if(m.material)m.material.wireframe=false;});
      const dpr=renderer.getPixelRatio();
      try {
        renderer.setPixelRatio(1);
        renderer.setSize(w,h,false);
        renderer.render(scene,copy);
        ctx.drawImage(canvas,0,0);
        return output;
      } finally {
        renderer.setSize(width,height,false);renderer.setPixelRatio(dpr);
        [box.visible,grid.visible,helper.visible]=restore;
        if(wire)root.traverse(m=>{if(m.material)m.material.wireframe=true;});
        schedule();
      }
    },
    dispose(){
      disposed=true;stopMotion();cancelAnimationFrame(next);
      observer.disconnect();handlers.abort();controls.dispose();gizmo.dispose();
      scene.background?.dispose();key.shadow.dispose();disposeMeshes(grid);disposeMeshes(box);disposeMeshes(root);
      renderer.dispose();
    },
  };
}
