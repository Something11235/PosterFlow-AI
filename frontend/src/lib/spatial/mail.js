// 标题：潮汐邮站
// 海边的橘色邮车已靠站，帆船随潮水起伏，两只海鸥在塔边滑翔。
const PI=Math.PI, TAU=PI*2;
function seed(n){
  return ()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296);
}
scene.clear();
controls.target.set(0,1.47,0);
camera.position.copy(controls.target).addScaledVector(new THREE.Vector3(6.15,5.45,10.5).normalize(),90);
camera.fov=2*Math.atan(4.32/90)*180/PI;
camera.near=1;
camera.far=350;
camera.updateProjectionMatrix();
controls.minDistance=19;
controls.maxDistance=185;
controls.update();
renderer.shadowMap.enabled=true;

// 将细分长方体的各面投向圆角，保留玩具漆面上的柔和高光。
function rounded(size,r){
  const geo=new THREE.BoxGeometry(...size,5,5,5);
  const {position,normal}=geo.attributes;
  const center=new THREE.Vector3(),v=new THREE.Vector3(),dimensions=new THREE.Vector3(...size);
  r=Math.min(r,...size.map(d=>d*.499));
  const inner=dimensions.clone().multiplyScalar(.5).addScalar(-r);
  for(let i=0;i<position.count;i++){
    v.fromBufferAttribute(position,i).divide(dimensions).multiplyScalar(2);
    center.set(Math.sign(v.x),Math.sign(v.y),Math.sign(v.z)).multiply(inner);
    if(Math.abs(v.x)<.3)v.x=0;
    if(Math.abs(v.y)<.3)v.y=0;
    if(Math.abs(v.z)<.3)v.z=0;
    v.normalize();
    normal.setXYZ(i,v.x,v.y,v.z);
    center.addScaledVector(v,r);
    position.setXYZ(i,center.x,center.y,center.z);
  }
  return geo;
}

// 同一部件按表面合并网格，保留顶点色和可单独调整的部件名称。
function draw(name,build,c){
  const group=new THREE.Group(),batches=new Map();
  group.name=name;
  scene.add(group);
  let label=name;
  function part(value){label=value}
  function put(geo,color,pos=[0,0,0],rot,finish='matte',scale){
    if(scale)geo.scale(...scale);
    if(rot?.isQuaternion)geo.applyQuaternion(rot);
    else if(rot)geo.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)));
    geo.translate(...pos);
    const key=label+'/'+(finish||'matte')+(finish==='glow'?color:'');
    if(!batches.has(key))batches.set(key,{label,finish,list:[],vertices:0,indices:0});
    const batch=batches.get(key);
    batch.list.push({geo,ink:new THREE.Color(color)});
    batch.vertices+=geo.attributes.position.count;
    batch.indices+=geo.index?.count??geo.attributes.position.count;
  }
  function box(color,pos,size,rot,r,finish){
    put(r?rounded(size,r):new THREE.BoxGeometry(...size),color,pos,rot,finish);
  }
  function cyl(color,pos,top,bottom,h,n=24,rot,finish){
    put(new THREE.CylinderGeometry(top,bottom,h,n),color,pos,rot,finish);
  }
  function orb(color,pos,size,rot,finish,faceted){
    const geo=faceted?new THREE.DodecahedronGeometry(.5):new THREE.SphereGeometry(.5,16,10);
    put(geo,color,pos,rot,finish,Array.isArray(size)?size:[size,size,size]);
  }
  function ring(color,pos,radius,width,rot=[PI/2,0,0],finish,arc=TAU){
    put(new THREE.TorusGeometry(radius,width,7,Math.max(6,Math.ceil(42*arc/TAU)),arc),color,pos,rot,finish);
  }
  function line(color,a,b,r){
    const d=new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    cyl(color,a.map((x,i)=>(x+b[i])/2),r,r,d.length(),8,
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize()));
  }
  function plate(color,points,depth,pos,rot){
    const outline=new THREE.Shape(points.map(p=>new THREE.Vector2(...p)));
    put(new THREE.ExtrudeGeometry(outline,{depth,bevelEnabled:false}).translate(0,0,-depth/2),color,pos,rot);
  }
  build({put,box,cyl,orb,ring,line,plate,c,part});
  for(const {list,vertices,indices,label,finish} of batches.values()){
    const geo=new THREE.BufferGeometry(),colors=new Float32Array(vertices*3);
    const positions=new Float32Array(vertices*3),normals=new Float32Array(vertices*3);
    const index=vertices>65535?new Uint32Array(indices):new Uint16Array(indices);
    let v=0,k=0;
    for(const {geo:g,ink} of list){
      const {position,normal}=g.attributes;
      positions.set(position.array,3*v);
      normals.set(normal.array,3*v);
      for(let i=0;i<position.count;i++)ink.toArray(colors,3*(v+i));
      const count=g.index?.count??position.count;
      for(let i=0;i<count;i++)index[k++]=v+(g.index?g.index.array[i]:i);
      v+=position.count;
      g.dispose();
    }
    geo.setIndex(new THREE.BufferAttribute(index,1));
    for(const [attr,array] of Object.entries({position:positions,normal:normals,color:colors}))
      geo.setAttribute(attr,new THREE.BufferAttribute(array,3));
    const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:finish==='gloss'?.26:.81});
    if(finish==='glow'){material.emissive.copy(list[0].ink);material.emissiveIntensity=.7;}
    const mesh=new THREE.Mesh(geo,material);
    mesh.name=label;
    mesh.castShadow=true;
    mesh.receiveShadow=finish!=='glow';
    group.add(mesh);
  }
  return group;
}

const white='#fff3d9', navy='#243952', gold='#eca847', wood='#9f5739';
const front=[PI/2,0,0];

function cliff({put,orb,line,box,c}) {
  const rnd=seed(42);
  const profile=Array.from({length:23},(_,i)=>{
    const angle=i*TAU/23, r=1+rnd()*0.1;
    return [2.51*r*Math.sin(angle),2.02*r*Math.cos(angle)];
  });
  const rock=['#526179','#616c7b','#717985','#485970','#838681'];
  function layer(color,y,topScale,floor,bottomScale,cap=false) {
    const data=[];
    for(let i=0;i<profile.length;i++){
      const a=profile[i],b=profile[(i+1)%profile.length];
      const pt=([x,z],k,h)=>[x*k,h,z*k];
      const [al,bl,ah,bh]=[pt(a,bottomScale,floor),pt(b,bottomScale,floor),pt(a,topScale,y),pt(b,topScale,y)];
      data.push(...al,...bl,...bh,...al,...bh,...ah);
      if(cap) data.push(0,y,0,...ah,...bh);
      if(floor===-0.2) data.push(0,floor,0,...bl,...al);
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(data,3));
    geo.computeVertexNormals();
    put(geo,color);
  }
  layer('#394c62',1.27,0.95,-0.2,1.023);
  for(let i=0;i<profile.length;i++){
    const [x,z]=profile[i];
    const r=rnd(),a=Math.atan2(x,z);
    const h=1.08+r*0.45;
    if(z>1.3 && Math.abs(x-0.25)<0.86) continue;
    orb(rock[i%5],[x*0.95,h*0.34,z*0.95],[1.36,h*1.28,1.04],[-0.28,a,0],null,true);
    orb(rock[(i+2)%5],[x*1.1,0.17,z*1.11],[0.62+rnd()*0.6,0.4+rnd()*0.7,0.7],[-0.6,a,0.3],null,true);
    if(i%4===1) orb('#4b8058',[x*0.93,1.32,z*0.95],[0.78,0.44,0.72],null,null,true);
  }
  layer('#a68565',1.37,1,1.27,0.95);
  layer('#518652',1.43,1.025,1.37,1);
  layer(c,1.48,0.995,1.43,1.025,true);
  for(let i=0;i<20;i++){
    const x=0.1*Math.sin(i*0.31)+0.25-i*0.038;
    orb('#f4d79b',[x,1.481,1.97-i*0.104],[0.61,0.025,0.54],null,null,true);
  }
  for(let i=0;i<12;i++) {
    const angle=0.44+i*0.42;
    const x=2.34*Math.sin(angle),z=1.88*Math.cos(angle);
    if (Math.abs(x)<0.67) continue;
    for(let k=0;k<4;k++) {
      const h=0.12+rnd()*0.23;
      orb(k%2?'#4d8744':'#72a246',[x+rnd()*0.25-0.1,1.465,z+rnd()*0.22-0.1],[0.38,h,0.29],null,null,true);
    }
    for(let j=0;j<3;j++) orb(j%2?'#fff1c7':'#ffbe30',[x-0.12+rnd()*0.2,1.59,z+0.035*j],0.072,null,null,true);
  }
  for(const s of [-1,1]) {
    const pts=[0,1,2,3].map(i=>[s*(0.68+i*0.44),1.59,1.68-i*i*0.065]);
    pts.forEach(([x,y,z],i)=>{
      box('#fde4b8',[x,y,z],[0.069,0.4,0.074]);
      if(i) line(white,[x,y+0.05,z],[pts[i-1][0],y+0.05,pts[i-1][2]],0.033);
    });
  }
}

function lighthouse({cyl,orb,box,ring,line,plate,c}) {
  cyl('#515a68',[0,0.105,0],0.72,0.82,0.21,12);
  cyl(white,[0,0.25,0],0.655,0.685,0.12,32);
  for (let i=0;i<5;i++) {
    const y=0.31+i*0.56;
    cyl(i%2?c:white,[0,y+0.28,0],0.64-(i+1)*0.053,0.64-i*0.053,0.561,32);
  }
  for(let i=0;i<3;i++) {
    const y=1.31+i*0.705,z=0.563-i*0.066;
    cyl(navy,[0,y,z],0.106,0.106,0.055,18,front);
    cyl('#88e9fc',[0,y,z+0.029],0.074,0.074,0.008,18,front,'glow');
    ring(gold,[0,y,z+0.032],0.093,0.017,[0,0,0]);
    box(navy,[0,y,z+0.052],[0.014,0.16,0.012]);
  }
  box(navy,[0,0.54,0.602],[0.29,0.49,0.11],null,0.03);
  cyl(navy,[0,0.778,0.59],0.145,0.145,0.11,16,front);
  box('#975338',[0,0.535,0.644],[0.207,0.443,0.056],null,0.018);
  orb(gold,[0.067,0.528,0.684],0.042);
  for(let i=0;i<3;i++) box('#ddd1b1',[0,0.245-i*0.097,0.74+i*0.13],[0.44,0.1,0.19]);
  for (const x of [-0.19,-0.38]) line('#ae6734',[x,0.75,-0.59],[x*0.68,3.08,-0.414],0.019);
  for(let i=0;i<13;i++) line('#b67f45',[-0.19+0.005*i,0.78+i*0.184,-0.59+i*0.014],[-0.38+0.01*i,0.78+i*0.184,-0.59+i*0.014],0.017);
  cyl(navy,[0,3.15,0],0.73,0.43,0.2,28);
  cyl('#254e63',[0,3.28,0],0.73,0.73,0.085,32);
  cyl(white,[0,3.37,0],0.395,0.413,0.19,24);
  cyl('#ffc56b',[0,3.725,0],0.34,0.34,0.54,12,null,'glow');
  for(let i=0;i<12;i++){
    const a=i*TAU/12;
    cyl(navy,[0.67*Math.sin(a),3.456,0.67*Math.cos(a)],0.019,0.019,0.306,8);
    if (i%2===0) box(navy,[0.354*Math.sin(a),3.746,0.354*Math.cos(a)],[0.043,0.63,0.044]);
  }
  ring(navy,[0,3.613,0],0.67,0.022);
  ring(navy,[0,3.48,0],0.67,0.014);
  cyl(navy,[0,4.012,0],0.49,0.49,0.08,20);
  cyl(c,[0,4.225,0],0.09,0.51,0.36,24);
  orb(gold,[0,4.438,0],0.165);
  cyl(navy,[0,4.68,0],0.014,0.022,0.57,8);
  plate(c,[[0,0],[0.52,-0.086],[0.32,-0.146],[0.39,-0.26],[0,-0.24]],0.028,[0,4.91,0]);
}

function sailboat({box,cyl,line,plate,c}) {
  cyl(c,[0,0.11,0],0.45,0.34,0.22,12);
  box(navy,[0,0.21,0],[0.85,0.12,0.76],null,0.05);
  plate(white,[[-0.72,0.18],[0.78,0.2],[0.54,-0.018],[-0.5,-0.032]],0.48,[0,0.12,0]);
  line(wood,[0,0.13,0],[0,1.88,0],0.029);
  plate(white,[[-0.027,0.37],[-0.72,0.37],[-0.025,1.69]],0.042,[0,0,0]);
  plate(c,[[0.086,0.385],[0.64,0.385],[0.086,1.49]],0.044,[0,0,0]);
  plate(c,[[0,0],[-0.35,-0.085],[0,-0.18]],0.034,[0,1.87,0]);
}

function pine({cyl,c}) {
  cyl('#694233',[0,0.32,0],0.079,0.098,0.64,8);
  for (let i=0;i<3;i++) cyl(i===0?'#194945':c,[0,0.63+i*0.415,0],0,0.47-i*0.067,0.885,9,[0,i*0.4,0]);
}
function boulder({orb,c}) { orb(c,[0,0.17,0],[1.37,0.91,0.99],[0.14,0.12,0.28],null,true); }
function gull({plate,c}) {
  plate(c,[[-0.59,0.22],[-0.3,0.2],[0,0.048],[0.3,0.2],[0.59,0.22],[0.31,0.13],[0,-0.081],[-0.31,0.13]],0.09,[0,0,0]);
}

function cloud({orb,c}) {
  orb(c,[0,0,0],[1.8,0.63,0.89]);
  orb(c,[0.4,0.12,0],[0.92,0.68,0.92]);
  orb(c,[-0.2,0.21,-0.1],0.91);
}

const bg=document.createElement('canvas');bg.width=bg.height=1024;const ctx=bg.getContext('2d');
const grad=ctx.createLinearGradient(0,0,0,1024);
grad.addColorStop(0,'#489ee5');grad.addColorStop(.40,'#abeaf8');grad.addColorStop(.67,'#d6f9f4');grad.addColorStop(1,'#8ad4ea');
ctx.fillStyle=grad;ctx.fillRect(0,0,1024,1024);
scene.background=new THREE.CanvasTexture(bg);scene.background.colorSpace=THREE.SRGBColorSpace;
scene.add(new THREE.HemisphereLight(0xfffaff,0xc7e6ff,1.72))
const key=new THREE.DirectionalLight(0xfff4cf,2.16);key.position.set(6.3,10,6.2);
key.castShadow=true;key.shadow.mapSize.set(2048,2048);key.shadow.bias=-.00018;key.shadow.normalBias=.009;
Object.assign(key.shadow.camera,{left:-6,right:6,top:6,bottom:-6,far:40,near:1});key.shadow.radius=3;key.shadow.camera.updateProjectionMatrix();scene.add(key)
const rim=new THREE.DirectionalLight(0xd7fdff,1.62);rim.position.set(-6,4,-6);scene.add(rim)
const rnd=seed(923),paint='#ff6324',steel='#1d314b',ivory='#fff2ca',ocean='#1cacbd';
const names=new Map([[cliff,'岬角'],[lighthouse,'灯塔'],[pine,'松树'],[boulder,'礁石'],
  [gull,'海鸥'],[cloud,'白云'],[sailboat,'帆船']]);
function prefab(shape,c,x,y,z,k=1,r=0,tilt=0){
  const g=draw(names.get(shape),shape,c);
  g.position.set(x,y,z);
  g.scale.fromArray(Array.isArray(k)?k:[k,k,k]);
  g.rotation.y=r;
  g.rotation.z=tilt;
  return g;
}

// 圆形海岛底座、码头边的涟漪与水花
draw('海湾',({cyl,orb,ring})=>{
  cyl('#204e73',[0,-.52,0],4.85,4.75,.20,160)
  cyl('#087597',[0,-.353,0],4.9,4.85,.15,160)
  cyl('#0c9db2',[0,-.179,0],4.91,4.9,.26,160)
  cyl(ocean,[0,-.052,0],4.91,4.91,.1,160,null,'gloss')
  ring('#8af5e9',[0,-.04,0],4.9,.019)
  for(let i=0;i<150;i++){
    const x=10*rnd()-5,z=10*rnd()-5;
    if(Math.hypot(x,z)>4.68)continue;
    const l=.055+rnd()*.33;
    orb(['#b7fbfa','#68dee3','#45cddd','#48d9d7'][i%4],[x,.008,z],[l,.015,.035],[0,.36,0])
    if(i%4===0)orb('#83f8fc',[x+.085,.009,z+.13],[l*.58,.019,.031],[0,.36,0])
  }
  for(let i=0;i<9;i++){
    const x=-4.16+i*1.04;
    for(const [radius,shade] of [[.197,'#2292ac'],[.205,'#9af6f8'],[.287,'#5de1e2']]){
      ring(shade,[x,.01,1.51],radius,.011,[PI/2,0,rnd()*TAU],null,3.8)
    }
  }
  for(let i=0;i<18;i++){
    const a=i*TAU/18;
    ring(i%3?'#32cace':'#baf8e6',[0,.006,0],4.62-rnd()*.91,.012,[PI/2,0,a],null,.08+rnd()*.19)
  }
})
// 在本机一次性绘制浅滩焦散，避免每帧重复运算，导出的 GLB 也保留水面纹理。
function lagoon(){
  const canvas=document.createElement('canvas');
  const n=canvas.width=canvas.height=640;
  const painter=canvas.getContext('2d'),image=painter.createImageData(n,n);
  const smooth=(a,b,x)=>{
    const y=Math.min(1,Math.max(0,(x-a)/(b-a)));
    return y*y*(3-2*y);
  };
  const jitter=a=>{const v=Math.sin(a)*7334.62;return .5+.76*(v-Math.floor(v)-.5)};
  const points=[];
  for(let y=-2;y<27;y++)for(let x=-2;x<27;x++)
    points.push([x+jitter(x*19.912+y*43.434),y+jitter(x*87.967+y*24.786)]);
  function caustic(u,v){
    const x=u+.126*Math.cos(v*3)-.207*Math.sin(v*1.83);
    const y=v+.126*Math.cos(u*3)-.207*Math.sin(u*1.83);
    const p=(Math.floor(y)+2)*29+Math.floor(x)+2;
    let first=3,second=3;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const q=points[p+i*29+j],d=(q[0]-x)**2+(q[1]-y)**2;
      if(d<first){second=first;first=d}else second=Math.min(d,second);
    }
    return smooth(0,.7,second)*Math.exp(-22*(second-first));
  }
  for(let row=0;row<n;row++)for(let col=0;col<n;col++){
    const x=(col+.5)/n,y=1-(row+.5)/n,r=2*Math.hypot(x-.5,y-.5);
    if(r>1.01)continue;
    const sand=1-smooth(.08,.5,Math.hypot(x-.31,y-.72));
    const light=caustic(x*13,y*16)+.32*caustic(x*24,y*24),edge=smooth(.976,.999,r);
    const mix=.22+.61*sand+.21*Math.sin(r*9.4)+.12*Math.sin(x*15);
    const i=(row*n+col)*4;
    image.data[i]=255*(.105+.215*mix+.65*light+.1*edge);
    image.data[i+1]=255*(.69+.30*mix+.53*light+.18*edge);
    image.data[i+2]=255*(.81+.114*mix+.53*light+.16*edge);
    image.data[i+3]=255;
  }
  painter.putImageData(image,0,0);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  return map;
}
const water=new THREE.Mesh(new THREE.CircleGeometry(4.886,160),
  new THREE.MeshBasicMaterial({map:lagoon(),transparent:true,opacity:.62,depthWrite:false}));
water.name='水面折光';
water.rotation.x=-PI/2;
scene.add(water);

// 岬角、灯塔与礁石
prefab(cliff,'#87bc3c',-1.89,.01,-1.87,[.78,.71,.76],-.25);
prefab(lighthouse,'#ef4631',-1.99,1.045,-2.01,.692,-.21)
for(const [x,z,k] of [[-3.29,-1.37,.65],[-2.89,-2.65,.72],[-1.13,-2.7,.91],[-.89,-1.99,.55],[-1.41,-1.46,.36],[-3.52,-1.2,.39]])prefab(pine,'#288c4a',x,1.03,z,k);
for(const [x,z,k] of [[-3.25,2.28,.49],[-3.65,1.9,.32],[-3.89,-.28,.4],[3.94,-2.08,.31],[4.24,-1.68,.55],[4.13,-1.1,.24],[-1.75,3.75,.23]])prefab(boulder,'#627985',x,.008,z,k);
// 船边浪花与站台花盆
draw('浪花与花盆',({box,orb,ring})=>{
  for(const [x,z] of [[-3.06,3.12],[-2.44,2.72],[2.68,2.83],[-3.36,2.22]]){
    let delta=x>0?.34:0;
    for(let t=0;t<3;t++) ring(t===1?'#c5fafa':'#4bdfdd',[x,.013,z],.18+delta+t*.11,.012,[PI/2,0,t*1.6],null,3.2)
  }
  const x=3.322,z=-1.22;
  box('#945031',[x,1.218,z],[.27,.282,.946],null,.05)
  for(let j=0;j<14;j++) {
    let z1=z+rnd()*.86-.43,x1=x+rnd()*.18-.09;
    orb('#66ac38',[x1,1.359,z1],.171,null,null,true);
    orb(j%3?'#fee85b':ivory,[x1,1.414+rnd()*.072,z1],.116,null,null,true);
  }
})
// 海上栈桥与邮局
draw('站台',({plate,cyl,box,orb,line,part})=>{
  const p='#966243',post='#db3929';
  part('栈桥与铁轨');
  for(let x=-4.16;x<4.5;x+=1.04) {
    for(const z of [.55,1.51]){
      cyl('#7a6253',[x,.29,z],.088,.094,.7,12);
      cyl('#928477',[x,.081,z],.108,.108,.135,12)
    }
    if(x<4)line('#825238',[x,.11,1.49],[x+.65,.56,1.49],.056)
  }
  box('#714232',[0,.57,1.02],[9.08,.19,1.28],null,.025);
  box('#cd8f51',[0,.664,1.63],[9.11,.09,.09]);
  for(let i=0;i<39;i++){
    const x=-4.42+i*.2325;
    box(i%3?p:'#c1854a',[x,.72,1.035],[.143,.095,1.17])
  }
  for(const z of [.68,1.385]){
    box(steel,[0,.789,z],[9.03,.072,.084])
    box('#d1dad6',[0,.832,z],[9.04,.027,.079])
  }
  part('木质站房');
  for (const x of [-.27,.9,2.18,3.08])for(const z of [-2.16,.22])cyl('#514941',[x,.49,z],.095,.13,1.1,14);
  box('#744633',[1.44,.88,-1.06],[4.08,.22,2.73],null,.05);
  for(let i=0;i<24;i++)box(i%2?'#d99b63':'#e8af70',[-.53+i*.17,1.029,-1.06],[.16,.12,2.75]);
  box('#ffca43',[1.44,1.095,.14],[4.08,.02,.07]);
  box('#f3dfad',[1.3,1.832,-1.432],[2.37,1.5,1.52],null,.038);
  part('绿瓦屋顶');
  plate('#ffeabc',[[-.76,0],[.76,0],[0,.65]],2.37,[1.3,2.56,-1.43],[0,PI/2,0])
  for(const s of [-1,1]){
    box('#1c5455',[1.3,2.81,-1.43+s*.48],[2.69,.132,1.3],[s*.661,0,0],.035)
    for(let i=0;i<17;i++)box(i%3?'#178e89':'#199691',[.018+.16*i,2.884,-1.43+s*.49],[.154,.086,1.32],[s*.661,0,0],.015)
  }
  box('#276f72',[1.3,3.303,-1.43],[2.81,.114,.16],null,.044);
  box('#b06443',[.52,2.99,-1.72],[.33,.88,.35],null,.022)
  box('#803934',[.52,3.438,-1.72],[.42,.12,.42])
  part('窗户');
  for(const x of [.22,1.35,2.346])box(p,[x,1.85,-.65],[.081,1.52,.09]);
  for(const x of [.54,1.77]){
    box('#945331',[x,1.86,-.632],[.62,.71,.12]);
    box('#21516a',[x,1.86,-.553],[.54,.61,.082]);
    box(ivory,[x,1.86,-.51],[.035,.61,.014])
  }
  box('#56918b',[2.484,1.75,-1.23],[.097,1.3,.56])
  part('条纹雨篷');
  for(const x of [.085,1.21,2.42])box('#945331',[x,1.73,-.05],[.093,1.25,.103]);
  box('#216a63',[1.24,2.418,-.42],[2.83,.09,.98],[.14,0,0])
  for(let i=0;i<18;i++)box(i%2?ivory:'#35aca4',[-.11+.159*i,2.48,-.425],[.161,.084,.99],[.14,0,0],.02)
  part('时钟');
  for(const [r,x,col] of [[.273,2.515,steel],[.231,2.541,ivory]])cyl(col,[x,2.596,-1.43],r,r,.043,32,[0,0,PI/2])
  line(steel,[2.568,2.596,-1.43],[2.568,2.728,-1.43],.017)
  line(steel,[2.568,2.596,-1.43],[2.568,2.605,-1.535],.017)
  part('邮筒');
  cyl(post,[2.92,1.495,-.37],.072,.081,.84);
  box(post,[2.92,1.89,-.37],[.435,.53,.48],null,.1)
  box('#6c322a',[2.92,1.95,-.113],[.275,.05,.025])
  box('#fff7e5',[2.92,1.792,-.111],[.171,.114,.016])
  cyl('#913e26',[2.92,1.14,-.37],.183,.208,.093);
  for(let i=0;i<4;i++){
    const x=3.25-rnd()*.32,z=-1.23-rnd()*.6;
    cyl('#c06231',[x,1.25,z],.176,.113,.33,10);orb('#6ca92e',[x,1.5+rnd()*.12,z],[.46,.53,.47],null,null,true);
  }
})
// 橘色单节邮车
draw('海岛邮车',({box,cyl,line,part})=>{
  const a=-.78,z=1.035, dark='#193344',windows='#214663',silver='#7e939f';
  const block=(c,x,y,d,w,h,l,r=0,m)=>box(c,[x+a,y,z+d],[w,h,l],null,r,m);
  part('车漆');
  block(dark,0,1.136,0,3.71,.26,1.064,.09)
  block('#ff5519',0,1.53,0,3.88,.72,1.198,.118)
  block('#ffecc3',0,2.12,0,3.88,.84,1.195,.097);
  block('#ee4920',0,1.78,0,3.893,.084,1.215,.039);
  block('#203846',0,2.54,0,3.956,.093,1.274,.044);
  block('#e9e6d3',0,2.6,0,3.99,.161,1.282,.08)
  for(const s of [-1,1]) {
    part('车窗');
    for(let i=0;i<6;i++){
      const x=-1.53+i*.601;
      if(i===4)continue;
      block(dark,x,2.164,.6*s,.538,.565,.06,.03);
      block(windows,x,2.17,.63*s,.477,.504,.026,.012,'gloss');
      block('#8ed7e3',x,2.34,.645*s,.463,.058,.016);
      block('#749ba9',x,2.22,.645*s,.463,.023,.017);
    }
    part('车门');
    block('#d35228',.862,1.864,.6*s,.599,1.28,.044,.021)
    for(const x of [.729,.994]){
      block(ivory,x,1.889,.631*s,.246,1.191,.024,.009)
      block('#285164',x,2.117,.649*s,.193,.559,.02,.009)
    }
    block(dark,.861,1.241,s*.642,.598,.05,.129)
    for(const side of [-1,1]){
      part('驾驶窗');
      block('#253947',1.927*side,2.147,s*.242,.066,.565,.452,.026)
      block('#32627c',1.964*side,2.158,s*.242,.023,.508,.388)
      block('#a2edf0',1.98*side,2.317,s*.242,.01,.059,.384)
      part('车灯');
      cyl(dark,[a+side*1.948,1.533,z+s*.347],.112,.112,.058,22,[0,0,PI/2]);
      cyl('#ffdf71',[a+side*1.992,1.533,z+s*.347],.084,.084,.058,22,[0,0,PI/2],'glow');
      part('轮对');
      for(const xx of [1.078,1.49]){
        const x=xx*side;
        cyl('#182b3c',[x+a,1.031,z+.408*s],.195,.195,.135,22,[PI/2,0,0])
        cyl('#617587',[x+a,1.031,z+.481*s],.11,.11,.033,22,[PI/2,0,0])
      }
    }
    part('保险杠与车顶');
    block('#243749',s*1.927,1.302,0,.124,.104,1.12,.034)
    block('#173f48',s*1.99,1.176,0,.153,.15,.4,.02)
    block(silver,s*.995,2.765,0,.671,.179,.62,.04)
    for(let i=0;i<6;i++)block(steel,s*.995-.238+i*.094,2.862,.004,.031,.03,.493)
  }
  part('信封');
  block(ivory,-.27,1.483,.602,.456,.244,.035)
  for(const dx of [-1,1])line('#ee5827',[a-.27+.23*dx,1.6,z+.625],[a-.27,1.444,z+.625],.017)
  part('受电弓');
  for(const side of [-1,1]){
    const zz=z+side*.12;
    line(dark,[a-.27,2.696,zz],[a+.05,2.96,zz],.023);
    line(dark,[a+.05,2.96,zz],[a-.317,3.165,zz],.023);
  }
  block(dark,-.317,3.17,0,.083,.064,.59,.022)
  block('#465663',-.25,2.733,0,.36,.089,.474,.025)
})
const boat=prefab(sailboat,'#e9421c',2.68,.015,2.83,.66,.16);
for(const [x,z,r] of [[-3.06,3.12,.14],[-2.44,2.72,.16]]){
  draw('浮标',({cyl})=>{
    cyl(paint,[x,.082,z],r,r,.16,9);
    cyl(ivory,[x,.19,z],r*.67,r,.08,9);
    cyl(paint,[x,.32,z],.031,r*.67,.19,9);
  })
}
prefab(cloud,'#fff8eb',-3.61,3.57,.21,[1.42,.96,1],.45)
prefab(cloud,'#fbfbff',2.38,3.96,-2.75,[1.42,.99,1],.46)
const nearBird=prefab(gull,ivory,-.32,4.403,-2.19,.70,.35,.19)
const farBird=prefab(gull,ivory,1.042,4.179,-2.162,.57,.45,-.19)

// 只调整取景，不干预用户的环绕角度与滚轮缩放。
animate(t=>{
  const zoom=Math.min(1,camera.aspect*.75);
  if(camera.zoom!==zoom){camera.zoom=zoom;camera.updateProjectionMatrix();}
  boat.position.y=.023+.026*Math.sin(t*1.62);
  boat.rotation.z=.041*Math.sin(t*1.62+.38);
  boat.rotation.x=.048*Math.sin(t*1.14);
  nearBird.position.y=4.403+.081*Math.sin(t*1.69);
  nearBird.rotation.z=.19+.123*Math.sin(t*1.26);
  farBird.position.y=4.179+.063*Math.sin(t*1.97+.49);
  farBird.rotation.z=-.19+.124*Math.sin(t*1.32);
});
// END_SCENE
