// A fixed Three.js scene graph; the document supplies bounded numeric parameters, never executable code.
import * as THREE from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";

const rgb=value=>new THREE.Color(value);
function build(shot){
  const rig=new THREE.Group();
  const shell=new THREE.MeshStandardMaterial({color:rgb(shot.color),roughness:shot.material==="matte"?.8:.27,metalness:shot.material==="metal"?.56:.13});
  if(shot.material==="glass"){shell.transparent=true;shell.opacity=.68;}
  const steel=new THREE.MeshStandardMaterial({color:0xa6bfcd,roughness:.26,metalness:.69});
  const pad=new THREE.MeshStandardMaterial({color:0x142133,roughness:.77,metalness:.06});
  const core=new THREE.MeshStandardMaterial({color:0x060e1d,roughness:.55});
  const ink=new THREE.MeshStandardMaterial({color:0xbdebed,roughness:.4,emissive:0x162d38});
  function mesh(group,geo,mat,x=0,y=0,z=0){
    const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);group.add(m);return m;
  }
  function box(group,x,y,z,w,h,d,r,mat){
    return mesh(group,new RoundedBoxGeometry(w,h,d,3,r),mat,x,y,z);
  }
  function tube(radius,thickness,lift,mat){
    const path=new THREE.EllipseCurve(0,.035+lift,radius,.745,0,Math.PI,false,0);
    const curve=new THREE.CatmullRomCurve3(path.getPoints(42).map(v=>new THREE.Vector3(v.x,v.y,0)));
    const arc=mesh(rig,new THREE.TubeGeometry(curve,64,thickness,16,false),mat);
    arc.scale.z=1.68;
  }
  if(shot.subject==="headphones"){
    tube(.665,.068,.01,shell);tube(.626,.056,-.071,pad);
    for(const side of [-1,1]){
      box(rig,.65*side,-.06,0,.087,.342,.12,.034,steel);
      const cup=new THREE.Group();
      cup.position.set(.54*side,-.319,0);
      cup.rotation.z=.29*side;
      cup.rotation.y=.24*side;
      rig.add(cup);
      const disk=(x,r,t,mat)=>{
        const m=mesh(cup,new THREE.CylinderGeometry(r,r,t,48,1),mat,side*x);
        m.rotation.z=Math.PI/2;m.scale.x=1.18;return m;
      };
      disk(0,.324,.165,shell);
      disk(.093,.322,.031,steel);
      disk(.117,.294,.06,pad);
      disk(.151,.287,.038,shell);
      disk(-.104,.307,.084,core);
      disk(-.152,.242,.036,pad);
      const cushion=mesh(cup,new THREE.TorusGeometry(.259,.09,16,64),pad,-.18*side);
      cushion.rotation.y=Math.PI/2;cushion.scale.y=1.17;
      const detail=mesh(cup,new THREE.TorusGeometry(.264,.005,8,64),steel,.172*side);
      detail.rotation.y=Math.PI/2;detail.scale.y=1.18;
      for(let k=-1;k<=1;k++)box(cup,.172*side,0,k*.025,.01,k?.074:.15,.009,.004,ink);
      box(cup,.175*side,-.238,0,.01,.011,.03,.005,ink);
      for(let k=-2;k<=2;k++)box(cup,.15*side,.164,k*.016,.058,.008,.006,.002,core);
    }
  }else if(shot.subject==="bottle"){
    box(rig,0,-.13,0,.85,1.18,.42,.125,shell);
    box(rig,0,.6,0,.49,.32,.38,.037,steel);
    box(rig,0,-.14,.214,.69,.61,.012,.013,ink);
    box(rig,0,-.12,.223,.18,.014,.006,.002,pad);
  }else if(shot.subject==="device"){
    box(rig,0,0,0,.81,1.55,.1,.075,steel);
    box(rig,0,0,.037,.787,1.528,.081,.065,core);
    box(rig,0,0,.08,.724,1.453,.02,.054,shell);
    for(let i=-5;i<=5;i++)box(rig,i*.05,.05,.097,.028,.085+.24*(1+Math.cos(i)),.015,.009,ink);
  }else{
    for(let i=0;i<4;i++){
      const m=mesh(rig,new THREE.TorusGeometry(.694,.044,14,96),i%2?shell:steel);
      m.rotation.set(i*.48,.49+i*.3,i*.21);
    }
  }
  return rig;
}
function release(rig){
  const materials=new Set();
  rig?.traverse(m=>{m.geometry?.dispose();if(m.material)materials.add(m.material);});
  materials.forEach(m=>m.dispose());
}

export function createScene(size){
  const surface=document.createElement("canvas");
  const renderer=new THREE.WebGLRenderer({canvas:surface,antialias:size<=960,alpha:true,powerPreference:"low-power",preserveDrawingBuffer:false});
  const resolution=Math.min(size,1920,renderer.capabilities.maxTextureSize);
  renderer.setSize(resolution,resolution,false);
  renderer.setClearColor(0x000000,0);
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(33,1,.1,24);
  scene.add(new THREE.HemisphereLight(0xeffaff,0x547596,2.18));
  const lights=[[0xffefd6,4.8,3,4,5],[0x8ae7f7,6.8,-3,1,-2],[0xffffff,2.7,4,1,-3],[0x82b4ec,1.4,-2,-3,3]].map(([c,p,x,y,z])=>{
    const light=new THREE.DirectionalLight(c,p);light.position.set(x,y,z);scene.add(light);return light;
  });
  let rig,key;
  return {
    paint(ctx,pose,shot,time,sound){
      if(renderer.getContext().isContextLost())throw new Error("三维设备已断开，请重试或改为 2D 设计。");
      const spec=JSON.stringify([shot.subject,shot.color,shot.material]);
      if(key!==spec){
        if(rig){scene.remove(rig);release(rig);}
        rig=build(shot);scene.add(rig);key=spec;
      }
      const yaw=pose.angle+(shot.subject==="headphones"?-.44:.14);
      const distance=3.47-.14*pose.motion;
      camera.position.set(Math.sin(yaw)*distance,.31+.33*Math.sin(pose.angle),Math.cos(yaw)*distance);
      camera.lookAt(0,0,0);
      renderer.toneMappingExposure=shot.light/100;
      rig.rotation.set(.09*Math.sin(time),.14*pose.motion,-pose.tilt);
      lights[0].position.x=4*Math.cos(.88*time);
      lights[2].intensity=2.6+sound.attack*2;
      renderer.render(scene,camera);
      const d=pose.scale*1.136;
      ctx.drawImage(surface,pose.x-d/2,pose.y-d/2,d,d);
    },
    dispose(){
      release(rig);renderer.dispose();renderer.forceContextLoss();surface.width=surface.height=1;
    },
  };
}
