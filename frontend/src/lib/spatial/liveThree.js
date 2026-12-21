import {Box3,Box3Helper,DirectionalLight,GridHelper,HemisphereLight,Mesh,OrthographicCamera,
  PlaneGeometry,Scene,ShadowMaterial,Vector3,WebGLRenderer} from 'three';
import {buildPart,disposeMeshes,pose} from './geometry.js';
import {PREFABS} from './models.js';

// The same trusted geometry library backs the scene editor and the sketch.
// No part can supply its own shader, texture or constructor.
export function createLiveThree(canvas) {
  const context=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'});
  if(!context)throw new Error('WebGL2 unavailable');
  const renderer=new WebGLRenderer({canvas,context,alpha:true,antialias:true});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.autoUpdate=false;
  const scene=new Scene(),camera=new OrthographicCamera(-1,1,1,-1,.01,100);
  const key=new DirectionalLight(0xfff4d8,2.35),rim=new DirectionalLight(0x9eccff,2.2);
  key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  key.shadow.bias=-.0002;
  rim.position.set(1,2,-2);
  const grid=new GridHelper(1,32,0x82b5f9,0x4a74a5);
  grid.material.transparent=true;
  grid.material.opacity=.2;
  const floor=new Mesh(new PlaneGeometry(1,1),new ShadowMaterial({opacity:.42}));
  floor.rotation.x=-Math.PI/2;
  floor.receiveShadow=true;
  const active=new Box3Helper(new Box3(),0xbbe9ff);
  active.material.transparent=true;
  scene.add(grid,floor,active,new HemisphereLight(0xe2eeff,0xa7bbd6,1.4),key,key.target,rim);
  const nodes=[],center=new Vector3(),goal=new Vector3(),size=new Vector3();
  let span=0,targetSpan=0,last=0;
  function update({parts},time) {
    const bounds=new Box3();
    let added=0;
    for(const [i,part] of parts.entries()){
      const id=JSON.stringify({...part,name:''});
      if(nodes[i]?.id!==id) {
        const item={material:'gloss',rotation:[0,0,0],...part,kind:part.kind==='plane'?'box':part.kind};
        const group=buildPart(item,PREFABS);
        pose(group,item);
        if(nodes[i])remove(nodes[i]);
        nodes[i]={id,group,scale:group.scale.clone(),box:new Box3().setFromObject(group),
          born:time+Math.min(added++*64,650)};
        scene.add(group);
      }
      bounds.union(nodes[i].box);
    }
    for(const old of nodes.splice(parts.length))remove(old);
    bounds.getCenter(goal);
    bounds.getSize(size);
    targetSpan=Math.max(size.x,size.y,size.z,.01);
    if(!span){center.copy(goal);span=targetSpan;}
    grid.scale.setScalar(3.4*targetSpan);
    grid.position.set(goal.x,bounds.min.y-targetSpan*.007,goal.z);
    floor.position.copy(grid.position);
    floor.scale.setScalar(3.4*targetSpan);
    key.position.set(-2.5,4,2).multiplyScalar(targetSpan).add(goal);
    key.target.position.copy(goal);
    Object.assign(key.shadow.camera,{left:-targetSpan,right:targetSpan,top:targetSpan,
      bottom:-targetSpan,near:.01*targetSpan,far:10*targetSpan});
    key.shadow.normalBias=targetSpan*.002;
    key.shadow.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate=true;
  }
  function remove({group}){scene.remove(group);disposeMeshes(group);}

  function draw(now,still) {
    const w=canvas.width,h=canvas.height,aspect=w/h;
    const dt=Math.max(0,now-last);
    last=now;
    const ease=still?1:1-Math.exp(-dt/135);
    center.lerp(goal,ease);
    span+=(targetSpan-span)*ease;
    let changing=false;
    for(const {group,scale,born} of nodes) {
      const t=still?1:Math.min(1,Math.max(0,(now-born)/580));
      group.visible=t>0;
      group.scale.copy(scale).multiplyScalar(1-(1-t)**3);
      if(t<1 || (!still && now-dt<born+580))changing=true;
    }
    if(changing)renderer.shadowMap.needsUpdate=true;
    const latest=nodes.at(-1),age=now-latest.born;
    active.visible=!still && age>=0 && age<1250;
    if(active.visible){
      active.box.copy(latest.box).expandByScalar(targetSpan*.006);
      active.material.opacity=.56*(1-age/1250);
    }
    // Keep the front in view. A slow arc shows depth without going behind
    // the subject. Scale and center adapt whenever an arriving part extends it.
    const angle=.53+(still?0:.37*Math.sin(now*.00022));
    const half=.59*Math.max(
      (size.x*Math.cos(angle)+size.z*Math.sin(angle))/aspect,
      size.y*.92+.4*(size.x*Math.sin(angle)+size.z*Math.cos(angle)),.01
    )*span/targetSpan;
    Object.assign(camera,{left:-half*aspect,right:half*aspect,top:half,bottom:-half,near:span*.05,far:span*12});
    camera.position.set(Math.sin(angle),.43,Math.cos(angle)).multiplyScalar(span*4).add(center);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    renderer.render(scene,camera);
    return !still;
  }
  return {update,draw,resize:(w,h)=>renderer.setSize(w,h,false),dispose(){
    disposeMeshes(scene);
    key.shadow.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }};
}
