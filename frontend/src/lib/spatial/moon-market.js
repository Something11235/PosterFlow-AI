 // 标题：月灯便利店・雨の街角
(()=>{
const T=THREE,PI=Math.PI,TAU=2*PI;
let seed=973124;
const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
const R=(a,b)=>a+(b-a)*rand(),pick=a=>a[Math.floor(rand()*a.length)];
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),C=c=>new T.Color(c);
const world=new T.Group(),land=new T.Group(),weather=new T.Group();
scene.add(world,land,weather);
renderer.toneMapping=T.NoToneMapping;
if(renderer.outputColorSpace!==undefined)renderer.outputColorSpace=T.SRGBColorSpace;
scene.fog=null;
function canvas(w,h,fn){
 const a=document.createElement('canvas');a.width=w;a.height=h;
 const c=a.getContext('2d');fn(c,w,h);
 const t=new T.CanvasTexture(a);t.colorSpace=T.SRGBColorSpace;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return t;
}
function rect(c,x,y,w,h,col){c.fillStyle=col;c.fillRect(x,y,w,h)}
function text(c,s,x,y,size,col,weight=800,align='center'){
 c.fillStyle=col;c.font=`${weight} ${size}px "Hiragino Kaku Gothic ProN","Yu Gothic","Noto Sans CJK JP","Microsoft YaHei",sans-serif`;
 c.textAlign=align;c.textBaseline='middle';c.fillText(s,x,y);
}
function circle(c,x,y,r,col){c.beginPath();c.arc(x,y,r,0,TAU);c.fillStyle=col;c.fill()}
function grad(c,x,y,r,col,end='rgba(0,0,0,0)'){
 const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,end);c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
}
function line2(c,x1,y1,x2,y2,col,w){
 c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.lineWidth=w;c.strokeStyle=col;c.stroke();
}
function logo(c,x,y,r){
 circle(c,x,y,r,'#0a555f');circle(c,x,y,r*.93,'#087a7b');
 circle(c,x-r*.045,y+r*.025,r*.71,'#fff3a2');
 circle(c,x+r*.21,y-r*.22,r*.59,'#087a7b');
 for(const [a,b,s] of [[.24,-.11,.26],[-.08,-.47,.11],[.46,.22,.09]]){
  c.beginPath();
  for(let i=0;i<8;i++){let k=i*PI/4,d=r*s*(i%2?.32:1);c.lineTo(x+r*a+Math.cos(k)*d,y+r*b+Math.sin(k)*d)}
  c.fillStyle='#fffac0';c.fill();
 }
}
scene.background=canvas(1024,1024,(c,w,h)=>{
 let g=c.createRadialGradient(510,420,40,510,480,720);
 g.addColorStop(0,'#303f65');g.addColorStop(.55,'#182746');g.addColorStop(1,'#090f25');
 c.fillStyle=g;c.fillRect(0,0,w,h);
 for(let i=0;i<42000;i++){c.fillStyle=rand()>.5?'rgba(115,169,255,.025)':'rgba(5,10,30,.045)';c.fillRect(rand()*w,rand()*h,1.2,1.2)}
});
let layer=world,basis=new T.Matrix4();
const temp=new T.Object3D(),up=V(0,1,0),batches=new Map(),edgeSets=new Map();
function matrix(x,y,z,sx=1,sy=1,sz=1,ry=0,rz=0,rx=0){
 temp.position.set(x,y,z);temp.scale.set(sx,sy,sz);temp.rotation.set(rx,ry,rz,'YXZ');temp.updateMatrix();
 return new T.Matrix4().multiplyMatrices(basis,temp.matrix);
}
function at(x,y,z,ry,fn,rz=0,rx=0){
 const p=basis;basis=matrix(x,y,z,1,1,1,ry,rz,rx);fn();basis=p;
}
function on(g,fn){let l=layer,b=basis;layer=g;basis=new T.Matrix4();fn();layer=l;basis=b}
function attach(obj,m){
 m.decompose(obj.position,obj.quaternion,obj.scale);layer.add(obj);return obj;
}
function colored(g,type){
 const n=g.attributes.normal,a=[];
 for(let i=0;i<n.count;i++){
  let x=n.getX(i),y=n.getY(i),z=n.getZ(i);
  let f=type==='box'?(y>.7?1.12:y<-.7?.48:z>.7?1:z<-.7?.75:x>.7?.81:.7):(.68+.28*Math.max(0,y)+.22*Math.max(0,z)-.07*x);
  a.push(f,f*(y<-.4?.95:1),f*(y<-.4?1.06:1));
 }
 g.setAttribute('color',new T.Float32BufferAttribute(a,3));return g;
}
const geos={
 box:colored(new T.BoxGeometry(1,1,1),'box'),
 cyl:colored(new T.CylinderGeometry(1,1,1,12),'cyl'),
 fine:colored(new T.CylinderGeometry(1,1,1,24),'cyl'),
 cone:colored(new T.CylinderGeometry(.62,1,1,10),'cyl'),
 pot:colored(new T.CylinderGeometry(1,.73,1,12),'cyl'),
 ball:colored(new T.SphereGeometry(1,12,8),'ball'),
 leaf:colored(new T.OctahedronGeometry(1,0).toNonIndexed?new T.OctahedronGeometry(1,0):new T.OctahedronGeometry(1,0),'ball'),
 peb:colored(new T.DodecahedronGeometry(1,0),'ball'),
 ring:colored(new T.TorusGeometry(1,.075,6,28),'ring'),
 thinRing:colored(new T.TorusGeometry(1,.032,5,28),'ring')
};
const instanceMat=new T.MeshBasicMaterial({vertexColors:true});
function inst(type,m,c){
 if(!batches.has(layer))batches.set(layer,{});
 let b=batches.get(layer);if(!b[type])b[type]=[];
 b[type].push([m,c]);
}
const corners=[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]];
const pairs=[0,1,1,2,2,3,3,0,4,5,5,6,6,7,7,4,0,4,1,5,2,6,3,7];
function outline(m,o){
 if(!edgeSets.has(layer))edgeSets.set(layer,[[],[]]);
 let ar=edgeSets.get(layer)[o===2?1:0];
 let pts=corners.map(p=>V(...p).applyMatrix4(m));
 for(let i of pairs)ar.push(...pts[i].toArray());
}
function box(x,y,z,w,h,d,c,o=0,rz=0,rx=0,ry=0){
 let m=matrix(x,y,z,w,h,d,ry,rz,rx);inst('box',m,c);if(o)outline(m,o);
}
function cyl(x,y,z,r,h,c,type='cyl',rx=0,rz=0){inst(type,matrix(x,y,z,r,h,r,0,rz,rx),c)}
function ball(x,y,z,a,b,d,col,kind='ball',rz=0,rx=0,ry=0){inst(kind,matrix(x,y,z,a,b,d,ry,rz,rx),col)}
function ring(x,y,z,r,c,thin=false,ry=0,rx=0){inst(thin?'thinRing':'ring',matrix(x,y,z,r,r,r,ry,0,rx),c)}
function stick(a,b,r,c,kind='cyl'){
 const p=V(...a),q=V(...b),dir=q.clone().sub(p),len=dir.length();
 if(len<.00001)return;
 const m=new T.Matrix4().compose(p.add(q).multiplyScalar(.5),new T.Quaternion().setFromUnitVectors(up,dir.normalize()),V(r,len,r));
 inst(kind,new T.Matrix4().multiplyMatrices(basis,m),c);
}
function path(points,r,c){for(let i=1;i<points.length;i++)stick(points[i-1],points[i],r,c)}
function arc(x,y,z,r,a,b,th,col,num=14){
 let pts=[];for(let i=0;i<=num;i++){let t=a+(b-a)*i/num;pts.push([x+r*Math.cos(t),y+r*Math.sin(t),z])}path(pts,th,col);
}
const planeG=new T.PlaneGeometry(1,1),texM=new Map();
function basic(map,trans=false,opacity=1,side=T.FrontSide){
 let key=map.uuid+'_'+trans+'_'+opacity+'_'+side;
 if(!texM.has(key))texM.set(key,new T.MeshBasicMaterial({map,transparent:trans,opacity,depthWrite:!trans,side,toneMapped:false}));
 return texM.get(key);
}
function panel(tex,x,y,z,w,h,ry=0,rx=0,trans=false,op=1,double=false){
 return attach(new T.Mesh(planeG,basic(tex,trans,op,double?T.DoubleSide:T.FrontSide)),matrix(x,y,z,w,h,1,ry,0,rx));
}
function flat(tex,x,y,z,w,d,ry=0,trans=false,op=1){return panel(tex,x,y,z,w,d,ry,-PI/2,trans,op)}
function flush(){
 for(let [group,dict] of batches){
  for(let key in dict){
   let list=dict[key],mesh=new T.InstancedMesh(geos[key],instanceMat,list.length);
   list.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,C(c))});
   mesh.instanceMatrix.needsUpdate=true;mesh.frustumCulled=false;group.add(mesh);
  }
 }
 for(let [group,arr] of edgeSets)arr.forEach((a,i)=>{
  if(!a.length)return;
  let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(a,3));
  let m=new T.LineBasicMaterial({color:i?0x10182b:0x192335,transparent:true,opacity:i?.71:.39,depthWrite:false});
  let s=new T.LineSegments(g,m);s.renderOrder=2;group.add(s);
 });
}
const glowMap=canvas(128,128,(c,w,h)=>{
 let g=c.createRadialGradient(64,64,0,64,64,64);
 g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.12,'rgba(255,255,255,.68)');g.addColorStop(.34,'rgba(255,255,255,.27)');g.addColorStop(.7,'rgba(255,255,255,.065)');g.addColorStop(1,'rgba(255,255,255,0)');
 c.fillStyle=g;c.fillRect(0,0,w,h);
});
function glow(x,y,z,w,h,col,op){
 const m=new T.SpriteMaterial({map:glowMap,color:col,transparent:true,opacity:op,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false});
 let s=new T.Sprite(m);s.position.copy(V(x,y,z).applyMatrix4(basis));s.scale.set(w,h,1);s.renderOrder=7;layer.add(s);return s;
}
const shadeMap=canvas(128,128,(c,w,h)=>{
 let g=c.createRadialGradient(64,64,0,64,64,64);
 g.addColorStop(0,'rgba(8,14,37,.97)');g.addColorStop(.44,'rgba(10,16,34,.7)');g.addColorStop(1,'rgba(8,14,35,0)');
 c.fillStyle=g;c.fillRect(0,0,w,h);
});
function shadow(x,y,z,w,d,op=.65){return flat(shadeMap,x,y,z,w,d,0,true,op)}
const groundShadow=flat(shadeMap,0,-.76,0,23,22,0,true,.75);
land.add(groundShadow);
const gtex=canvas(1536,1536,(c,w,h)=>{
 rect(c,0,0,w,h,'#34415e');
 const g=c.createLinearGradient(0,0,w*.7,h);
 g.addColorStop(0,'#303d5c');g.addColorStop(.65,'#374460');g.addColorStop(1,'#293554');
 c.fillStyle=g;c.fillRect(0,0,w,h);
 for(let i=0;i<185000;i++){
  c.fillStyle=rand()>.5?'rgba(161,186,220,.103)':'rgba(10,22,46,.14)';
  c.fillRect(rand()*w,rand()*h,R(.6,2.8),R(.6,2.2));
 }
 c.save();c.translate(768,768);c.scale(96,96);
 function mark(x,z,a,b,col='#c4d1dc'){rect(c,x-a/2,z-b/2,a,b,col)}
 for(let i=0;i<8;i++)mark(3.2,4.67+i*.415,2.32,.222);
 for(let i=0;i<7;i++)mark(5.28+i*.414,2.87,.224,1.83);
 mark(1.52,6.10,.17,3.13,'#afc2d3');mark(6.46,1.51,2.62,.15,'#a7bbce');
 mark(-3.31,4.65,9.35,.075,'#91aac4');mark(5.21,-3.22,.073,9.42,'#94aec6');
 for(let x=-7.3;x<1;x+=2.25)mark(x,7.45,1.06,.059,'#e2ad6a');
 for(let z=-7.25;z<1.5;z+=2.05)mark(7.55,z,.064,.88,'#e7b66c');
 mark(-5.3,5.57,2.53,.05,'#97a8bc');
 mark(-6.54,6.28,.055,1.44,'#97a8bc');mark(-4.06,6.28,.055,1.44,'#97a8bc');
 c.restore();
 grad(c,658,1190,340,'rgba(234,153,98,.26)');
 grad(c,943,1163,200,'rgba(255,195,123,.19)');
 grad(c,373,1252,215,'rgba(76,215,230,.24)');
 grad(c,1270,760,288,'rgba(62,184,239,.27)');
 grad(c,130,1200,220,'rgba(240,181,147,.25)');
 for(let i=0;i<17000;i++){
  c.fillStyle=`rgba(15,27,51,${rand()*.14})`;c.fillRect(rand()*w,rand()*h,R(.5,4),R(.5,1.6));
 }
});
const paveTex=canvas(1536,1536,(c,w,h)=>{
 rect(c,0,0,w,h,'#65738a');
 for(let j=0;j<42;j++)for(let i=-1;i<29;i++){
  let x=i*56+(j%2)*28,y=j*38;
  rect(c,x,y,55,37,pick(['#79849a','#77849b','#748197','#818a9f','#758398']));
  rect(c,x,y,55,1,'#97a3b1');rect(c,x,y+36,55,1,'#515e79');
 }
 for(let i=0;i<90000;i++){c.fillStyle=rand()>.5?'rgba(208,221,239,.07)':'rgba(34,52,79,.1)';c.fillRect(rand()*w,rand()*h,1.5,1.5)}
 c.globalCompositeOperation='source-atop';
 grad(c,640,970,470,'rgba(254,200,132,.82)');
 grad(c,945,905,295,'rgba(255,207,150,.67)');
 grad(c,297,995,224,'rgba(99,213,235,.44)');
 grad(c,1120,693,322,'rgba(238,190,126,.51)');
 grad(c,80,1050,165,'rgba(255,196,138,.45)');
 grad(c,280,240,460,'rgba(26,40,71,.66)');
});
function makeNoise(){
 const s=256,a=new Uint8Array(s*s*4),raw=new Float32Array(s*s);
 for(let i=0;i<raw.length;i++)raw[i]=rand();
 function n(x,y,f){
  x=x/s*f;y=y/s*f;let i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  u=u*u*(3-2*u);v=v*v*(3-2*v);
  function val(x,y){return raw[(y%f)*s+x%f]}
  return (val(i,j)*(1-u)+val(i+1,j)*u)*(1-v)+(val(i,j+1)*(1-u)+val(i+1,j+1)*u)*v;
 }
 for(let j=0;j<s;j++)for(let i=0;i<s;i++){
  let k=(j*s+i)*4;
  a[k]=255*(.52*n(i,j,4)+.28*n(i,j,8)+.13*n(i,j,16)+.07*n(i,j,32));
  a[k+1]=255*(.5*n(i,j,16)+.26*n(i,j,32)+.24*n(i,j,64));
  a[k+2]=255*rand();a[k+3]=255;
 }
 let tex=new T.DataTexture(a,s,s,T.RGBAFormat);tex.wrapS=tex.wrapT=T.RepeatWrapping;
 tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.needsUpdate=true;return tex;
}
const noise=makeNoise(),mirrorTarget=new T.WebGLRenderTarget(1024,768,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:true});
const mirrorCam=new T.PerspectiveCamera(),reflectMatrix=new T.Matrix4(),clock={value:0};
const waterVert=`
 varying vec3 wp;
 varying vec4 proj;
 uniform mat4 reflMat;
 void main(){
  vec4 p=modelMatrix*vec4(position,1.);
  wp=p.xyz;
  proj=reflMat*vec4(p.x,0.,p.z,1.);
  gl_Position=projectionMatrix*viewMatrix*p;
 }`;
const waterFrag=`
 uniform sampler2D map;
 uniform sampler2D mirrorMap;
 uniform sampler2D noiseMap;
 uniform float time;
 uniform float sidewalk;
 varying vec3 wp;
 varying vec4 proj;
 void main(){
  vec2 uv=wp.xz/16.+.5;
  vec3 pavement=texture2D(map,vec2(uv.x,1.-uv.y)).rgb;
  vec2 p=wp.xz;
  vec3 n=texture2D(noiseMap,p*.186).rgb;
  vec3 m=texture2D(noiseMap,p*vec2(.54,1.67)+vec2(0.,time*.021)).rgb;
  vec3 l=texture2D(noiseMap,p*vec2(.89,3.48)-vec2(time*.015,0.)).rgb;
  float pond=smoothstep(.423,.483,n.r*.82+n.g*.18);
  float shimmer=(m.g-.5)*.014+(l.g-.5)*.012+(l.b-.5)*.003;
  vec2 q=proj.xy/proj.w*.5+.5;
  q+=vec2((m.g-.5)*.006,shimmer*(1.9-pond*1.12))*(1.-.42*sidewalk);
  vec2 spread=vec2(.0013,.0032)*(1.8-pond);
  vec3 ref=texture2D(mirrorMap,q).rgb*.42;
  ref+=texture2D(mirrorMap,q+spread).rgb*.16;
  ref+=texture2D(mirrorMap,q-spread).rgb*.16;
  ref+=texture2D(mirrorMap,q+vec2(-spread.x,spread.y)*1.7).rgb*.13;
  ref+=texture2D(mirrorMap,q+vec2(spread.x,-spread.y)*1.7).rgb*.13;
  float stripe=smoothstep(.27,.57,pavement.r+pavement.g*.32);
  float amt=mix(.125,.51,pond)*(.67+.56*m.g)*(1.-.57*stripe);
  amt*=mix(1.,.37,sidewalk);
  vec3 col=pavement*(.83+.19*l.b-.2*pond)+ref*amt;
  col+=vec3(.006,.011,.021)*pond;
  col+=vec3(.007,.014,.024)*(1.-smoothstep(.0,.018,abs(n.r*.82+n.g*.18-.45)));
  col+=vec3(.045,.062,.083)*smoothstep(.92,1.,l.b)*pond;
  gl_FragColor=vec4(col,1.);
  #include <colorspace_fragment>
 }`;
function wetGeo(points,y,map,sidewalk){
 let pos=[],inds=[];
 for(let p of points)pos.push(p[0],y,p[1]);
 for(let i=1;i<points.length-1;i++)inds.push(0,i+1,i);
 let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(inds);
 let mat=new T.ShaderMaterial({uniforms:{map:{value:map},mirrorMap:{value:mirrorTarget.texture},noiseMap:{value:noise},reflMat:{value:reflectMatrix},time:clock,sidewalk:{value:sidewalk}},vertexShader:waterVert,fragmentShader:waterFrag,side:T.DoubleSide});
 let o=new T.Mesh(g,mat);land.add(o);return o;
}
const road=wetGeo([[-8,-8],[8,-8],[8,8],[-8,8]],.001,gtex,0);
const pavement=wetGeo([[-8,-8],[4.92,-8],[4.92,3.53],[4.2,4.25],[-8,4.25]],.181,paveTex,1);
let reflecting=false,lastReflect=-10;
function reflect(r,s,cam){
 if(reflecting||cam===mirrorCam||cam.position.y<=.06||clock.value===lastReflect)return;
 lastReflect=clock.value;reflecting=true;
 const wasLand=land.visible,wasRain=weather.visible;
 land.visible=false;weather.visible=false;
 let p=V();cam.getWorldPosition(p);p.y=-p.y;
 let dir=V();cam.getWorldDirection(dir);dir.y=-dir.y;
 let top=V(0,1,0).applyQuaternion(cam.quaternion);top.x=-top.x;top.z=-top.z;
 mirrorCam.position.copy(p);mirrorCam.up.copy(top);mirrorCam.lookAt(p.clone().add(dir));
 mirrorCam.projectionMatrix.copy(cam.projectionMatrix);mirrorCam.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
 mirrorCam.updateMatrixWorld();
 reflectMatrix.multiplyMatrices(mirrorCam.projectionMatrix,mirrorCam.matrixWorldInverse);
 let oldT=r.getRenderTarget(),xr=r.xr.enabled,sh=r.shadowMap.autoUpdate,oldAuto=r.autoClear;
 r.xr.enabled=false;r.shadowMap.autoUpdate=false;r.autoClear=true;
 try{r.setRenderTarget(mirrorTarget);r.clear();r.render(s,mirrorCam)}
 finally{r.setRenderTarget(oldT);r.xr.enabled=xr;r.shadowMap.autoUpdate=sh;r.autoClear=oldAuto;land.visible=wasLand;weather.visible=wasRain;reflecting=false}
}
road.onBeforeRender=reflect;pavement.onBeforeRender=reflect;
on(land,()=>{
 box(0,-.34,0,16,.63,16,0x24324f,2);
 box(0,-.08,0,16.04,.13,16.04,0x455570,2);
 box(0,-.605,0,15.93,.075,15.93,0x536482);
 box(0,-.69,0,15.69,.11,15.69,0x16223a,2);
 for(let i of [-1,1]){
  for(let j of [-1,1])for(let k=0;k<2;k++){
   cyl(i*(7.68-k*.14),-.325,j*8.007,.027,.018,0x8499b8,'cyl',PI/2);
   cyl(i*8.007,-.325,j*(7.68-k*.14),.027,.018,0x8499b8,'cyl',0,PI/2);
  }
 }
 box(-1.9,.083,-1.875,12.2,.17,12.25,0x4b5b75);
 box(4.55,.083,-2.24,.74,.17,11.52,0x4b5b75);
 at(4.455,.083,3.785,PI/4,()=>box(0,0,0,.98,.17,.28,0x4b5b75));
 for(let i=0;i<20;i++){
  let x=-7.698+i*.609;
  box(x,.116,4.218,.599,.215,.17,pick([0x8895a8,0x8391a5,0x73849c]),1);
 }
 for(let i=0;i<19;i++)box(4.895,.116,-7.699+i*.607,.17,.215,.597,pick([0x8696aa,0x758aa2,0x7d8ea6]),1);
 for(let i=0;i<3;i++)at(4.32+i*.24,.116,4.13-i*.24,PI/4,()=>box(0,0,0,.329,.215,.17,0x92a1b4,1));
 for(let x=-7.65;x<4.18;x+=.36)box(x,.009,4.394,.348,.014,.14,0x465570);
 for(let z=-7.8;z<3.5;z+=.36)box(5.07,.009,z,.14,.014,.346,0x44546e);
 function drain(x,z,a){
  at(x,0,z,a,()=>{
   box(0,.018,0,.76,.028,.29,0x17263b,1);
   for(let j=-5;j<=5;j++)box(.063*j,.037,0,.025,.018,.24,0x65778d);
   for(let j of [-1,1])box(0,.039,j*.124,.75,.02,.02,0x758a9e);
  });
 }
 drain(-3.42,4.42,0);drain(1.19,4.42,0);drain(5.1,-.3,PI/2);drain(5.1,-5.2,PI/2);
 function manhole(x,z){
  cyl(x,.012,z,.47,.022,0x1c2941,'fine');
  cyl(x,.026,z,.429,.013,0x485972,'fine');
  cyl(x,.037,z,.383,.012,0x29364e,'fine');
  ring(x,.047,z,.338,0x536783,true,0,PI/2);
  for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++){
   if(i*i+j*j>10)continue;
   box(x+i*.09,.048,z+j*.09,.062,.012,.025,0x536379,0,0,0,(i+j)%2?PI/4:-PI/4);
  }
 }
 manhole(-1.65,6.64);manhole(6.62,-2.96);
});
const floorTex=canvas(1024,768,(c,w,h)=>{
 rect(c,0,0,w,h,'#f1d7ae');
 for(let j=0;j<=13;j++)for(let i=0;i<=17;i++){
  rect(c,i*60,j*60,59,59,pick(['#ffe7bc','#fff0c8','#ffebc0','#f8e1b6']));
  rect(c,i*60,j*60,58,1,'#fffae0');
 }
 for(let x of [477,602])rect(c,x,300,5,472,'#e6a54f');
 for(let z=410;z<760;z+=110){
  line2(c,523,z,541,z-16,'#d59d5a',5);line2(c,540,z-16,558,z,'#d59d5a',5);
 }
 grad(c,20,200,300,'rgba(120,74,53,.25)');grad(c,1000,560,220,'rgba(145,88,50,.16)');
});
const signTex=canvas(2048,224,(c,w,h)=>{
 let g=c.createLinearGradient(0,0,0,h);
 g.addColorStop(0,'#48f9e1');g.addColorStop(.58,'#0ed1bb');g.addColorStop(1,'#089e9a');c.fillStyle=g;c.fillRect(0,0,w,h);
 rect(c,0,11,w,5,'#d5fff6');rect(c,0,180,w,13,'#ffc75c');rect(c,0,197,w,5,'#fffcc4');rect(c,0,212,w,7,'#80fff0');
 rect(c,434,7,1180,205,'#fff9d9');
 rect(c,445,12,1158,193,'#fffde6');
 logo(c,550,109,86);
 text(c,'みかづきマート',992,110,92,'#08716e',900);
 rect(c,1360,39,3,137,'#4cc0a5');
 text(c,'24',1478,82,95,'#ef6634',900);
 text(c,'H  O  U  R  S',1481,156,24,'#c68840',900);
 for(let i of [155,1890]){
  c.globalAlpha=.23;logo(c,i,93,52);c.globalAlpha=1;
 }
});
const sideSignTex=canvas(1536,224,(c,w,h)=>{
 let g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'#60f8de');g.addColorStop(1,'#08ac9d');c.fillStyle=g;c.fillRect(0,0,w,h);
 rect(c,0,10,w,6,'#cbfff2');rect(c,0,182,w,12,'#ffcb60');rect(c,0,199,w,6,'#fffec8');
 rect(c,276,7,985,206,'#fffce1');logo(c,397,112,83);
 text(c,'みかづきマート',858,114,94,'#0b7971',900);
});
const towerTex=canvas(512,640,(c,w,h)=>{
 rect(c,0,0,w,h,'#0a757a');rect(c,12,12,488,489,'#fffbe0');
 logo(c,256,205,164);text(c,'みかづきマート',256,420,47,'#075e61',900);
 rect(c,0,504,w,13,'#ffc559');text(c,'24 h   OPEN',256,573,58,'#c5fff0');
});
const posters=[];
function poster(kind){
 return canvas(256,354,(c,w,h)=>{
  let bg=['#df5743','#378c91','#ffbd4c','#f4e4b2','#425683','#ed9275','#3ca395'][kind];
  rect(c,0,0,w,h,'#fff5d0');rect(c,6,6,244,342,bg);
  if(kind===0){
   text(c,'おでん',128,49,46,'#fff5c2');text(c,'あつあつ',128,92,24,'#fff7d4');
   circle(c,126,202,89,'#a7362c');circle(c,126,197,76,'#ffcb72');
   for(let i=0;i<8;i++){let a=i*TAU/8;circle(c,126+Math.cos(a)*47,197+Math.sin(a)*43,19,pick(['#fff3cc','#cf8040','#fbeab7']))}
   text(c,'一品  90円',128,305,27,'#fff7d6');
  }else if(kind===1){
   text(c,'MOON',128,42,42,'#fff5d7');text(c,'C O F F E E',128,84,23,'#ffdd91');
   rect(c,68,145,119,115,'#f9edcf');rect(c,59,130,138,22,'#44342c');logo(c,128,202,36);
   text(c,'淹れたて',128,300,28,'#fff7cd');
  }else if(kind===2){
   text(c,'新 発 売',128,53,35,'#9f3937');
   circle(c,128,174,96,'#fff6cb');
   c.beginPath();c.moveTo(128,101);c.lineTo(53,219);c.lineTo(201,219);c.closePath();c.fillStyle='#fffef1';c.fill();
   rect(c,96,160,65,68,'#28504b');text(c,'おにぎり',128,296,37,'#954832');
  }else if(kind===3){
   rect(c,13,16,230,55,'#ed6c48');text(c,'街のお知らせ',128,45,27,'#fffadf');
   for(let j=0;j<7;j++){rect(c,27,93+j*28,R(134,205),7,j%3?'#a99073':'#53777c')}
   logo(c,194,294,35);text(c,'みかづき',73,303,19,'#427574');
  }else if(kind===4){
   for(let i=0;i<22;i++)circle(c,R(13,245),R(15,338),R(1,3),'#ffefa2');
   logo(c,128,136,85);text(c,'星空便り',128,255,39,'#fff3b5');text(c,'夜のひととき',128,303,22,'#e7f4ea');
  }else if(kind===5){
   text(c,'いちご',128,50,44,'#fff8da');text(c,'S W E E T S',128,95,19,'#a24948');
   circle(c,128,199,78,'#fff3d0');circle(c,128,191,50,'#e94b4c');
   for(let i=0;i<12;i++)circle(c,R(98,157),R(164,217),3,'#ffdf96');
   text(c,'季節限定',128,305,29,'#fffcec');
  }else{
   text(c,'冷たい',128,51,37,'#fffedc');text(c,'ドリンク',128,95,34,'#fffedc');
   for(let i=0;i<3;i++){rect(c,41+i*59,144,47,107,['#ffbd50','#ff7758','#def2dc'][i]);rect(c,46+i*59,131,37,15,'#e8f4ef');circle(c,64+i*59,195,15,'#fff9de')}
   text(c,'SALE !',128,302,38,'#fbef88');
  }
 });
}
for(let i=0;i<7;i++)posters.push(poster(i));
const roomLabel=(s,bg,fg='#fff9d8')=>canvas(512,100,(c,w,h)=>{
 rect(c,0,0,w,h,bg);rect(c,0,88,w,5,'#ffca68');text(c,s,256,46,47,fg,800);
});
const labels=[
 roomLabel('お弁当 ・ おにぎり','#d77b39'),roomLabel('冷たい飲みもの','#288d97'),roomLabel('お菓子 ・ パン','#c35440'),
 roomLabel('レジ  /  CHECKOUT','#217d75'),roomLabel('雑誌  /  BOOKS','#426789'),roomLabel('スタッフ専用','#667581')
];
const glassTex=canvas(512,512,(c,w,h)=>{
 let g=c.createLinearGradient(0,0,0,512);g.addColorStop(0,'rgba(117,199,224,.26)');g.addColorStop(.3,'rgba(172,228,240,.075)');g.addColorStop(.73,'rgba(68,149,197,.08)');g.addColorStop(1,'rgba(92,174,222,.23)');
 c.fillStyle=g;c.fillRect(0,0,w,h);
 for(let [x,a] of [[-90,31],[10,7],[340,58],[420,8]]){
  c.beginPath();c.moveTo(x+235,0);c.lineTo(x+235+a,0);c.lineTo(x+a,512);c.lineTo(x,512);c.closePath();c.fillStyle='rgba(195,239,255,.095)';c.fill();
 }
 for(let i=0;i<220;i++){let x=rand()*w,y=rand()*h;circle(c,x,y,R(.4,1.5),'rgba(227,249,255,.36)')}
});
const glassRain=canvas(512,1024,(c,w,h)=>{
 for(let i=0;i<65;i++){
  let x=rand()*w,y=rand()*h,a=R(9,97);
  let g=c.createLinearGradient(0,y-a,0,y);g.addColorStop(0,'rgba(218,246,255,0)');g.addColorStop(1,'rgba(225,249,255,.49)');
  line2(c,x-.8,y-a,x,y,g,R(.45,1.5));circle(c,x,y,R(.9,2.25),'rgba(225,245,255,.75)');
 }
});
glassRain.wrapT=T.RepeatWrapping;glassRain.wrapS=T.RepeatWrapping;
function glass(x,y,z,w,h){
 let p=panel(glassTex,x,y,z,w,h,0,0,true,.84,true);p.renderOrder=3;
 let q=panel(glassRain,x,y,z+.006,w,h,0,0,true,.55);q.renderOrder=4;
}
const wallTex=canvas(512,512,(c,w,h)=>{
 rect(c,0,0,w,h,'#8191a5');for(let j=0;j<24;j++)for(let i=0;i<6;i++){
  rect(c,i*104+(j%2?-52:0),j*23,103,22,pick(['#96a1b2','#8999ac','#8d9bac','#9da8b7']));
 }
});
const roofTex=canvas(1024,768,(c,w,h)=>{
 rect(c,0,0,w,h,'#536580');
 for(let j=0;j<12;j++)for(let i=0;i<16;i++){
  rect(c,i*64,j*64,63,63,pick(['#5b6d88','#5e6f89','#61728a','#596b83']));
  rect(c,i*64,j*64,63,1,'#8392a6');
 }
 for(let i=0;i<47000;i++){c.fillStyle=rand()>.5?'rgba(152,181,208,.13)':'rgba(28,42,72,.13)';c.fillRect(rand()*w,rand()*h,2,1)}
 grad(c,540,130,360,'rgba(31,42,63,.41)');
});
const cx=-1.325,cz=-1.825;
box(cx,.266,cz,9.61,.17,7.51,0xaab2b1,2);
flat(floorTex,cx,.357,cz,9.5,7.42);
box(cx,1.94,-5.48,9.55,3.19,.16,0xffdb9a,2);
box(-6.025,1.94,cz,.15,3.19,7.43,0xf6ce91,2);
box(3.373,1.94,-4.16,.155,3.19,2.78,0xeecb95,2);
at(3.455,0,-4.16,PI/2,()=>panel(wallTex,0,1.94,0,2.78,3.19));
at(-6.104,0,-1.835,-PI/2,()=>panel(wallTex,0,1.94,0,7.45,3.19));
at(cx,0,-5.566,PI,()=>panel(wallTex,0,1.94,0,9.5,3.19));
box(cx,3.413,cz,9.66,.15,7.56,0xffebbb,1);
box(cx,3.327,cz,9.42,.025,7.28,0xffe5a6);
for(let x=-5.3;x<3.3;x+=1.56){
 for(let z=-4.45;z<1.7;z+=2.08){
  box(x,3.265,z,.37,.082,1.49,0xd5b785,1);
  for(let i of [-1,1])box(x+i*.091,3.21,z,.095,.043,1.35,0xfffbd6);
 }
}
for(let z of [-4,-2.02,-.1,1.46])box(cx,3.29,z,9.39,.021,.027,0xc6a774);
const productCols=[0xe66842,0xf6bf43,0x78b984,0xd15a53,0x73b2d4,0xede1b0,0xf9a765,0x4f8e81,0xf9db74,0xc3474c];
const productDark=[0x833e38,0x9d6434,0x225e59,0x873d36,0x2c6280];
function drink(x,y,z,k,scale=1){
 let col=productCols[k%productCols.length],h=.243*scale,r=.066*scale;
 if(k%3===1){
  cyl(x,y+h*.41,z,r,h*.82,col);
  cyl(x,y+h*.84,z,r*.79,.065*scale,col,'cone');
  cyl(x,y+h*1.02,z,r*.55,.05*scale,0xe8e1c2);
  cyl(x,y+h*.49,z,r*1.018,.079*scale,0xffe9b3);
 }else{
  cyl(x,y+h*.46,z,r,h*.91,col);
  cyl(x,y+h*.93,z,r*1.02,.016*scale,0xe7dcc1);
  cyl(x,y+.012*scale,z,r*1.02,.013*scale,0xf7d9aa);
  box(x,y+h*.46,z+r,.083*scale,.061*scale,.006,0xffedc1);
 }
}
function bento(x,y,z,k){
 box(x,y+.036,z,.291,.067,.225,0x603f36,1);
 box(x,y+.078,z,.274,.025,.215,0xf0d6a4);
 box(x-.069,y+.099,z,.119,.031,.185,0xfff3d2);
 for(let i=0;i<3;i++)ball(x+.062,y+.103,z-.065+i*.062,.053,.03,.034,[0xc96a36,0x76a350,0xd99e4d][(k+i)%3],'peb');
 box(x+.082,y+.111,z+.085,.076,.012,.04,0xfff2bd);
}
function onigiri(x,y,z){
 let g=0xfff3d5;
 ball(x,y+.094,z,.118,.117,.078,g,'peb');
 box(x,y+.056,z+.056,.095,.111,.041,0x314d43,1);
 box(x,y+.139,z+.073,.054,.028,.009,0xe78851);
}
function pack(x,y,z,w,h,col,k){
 box(x,y+h*.5,z,w,h,.128,col,0,0,0,(k%3-1)*.038);
 box(x,y+h*.57,z+.068,w*.78,h*.34,.009,k%3===0?0xf9d363:0xffedca);
 box(x,y+h*.61,z+.074,w*.48,h*.079,.005,productDark[k%5]);
 box(x,y+h-.014,z,w*1.03,.027,.134,k%2?0xfbe1ab:col);
}
function rack(x,z,width,height,rows,kind=0,angle=0){
 at(x,0,z,angle,()=>{
  box(0,.434,0,width,.156,.68,0x9f7653,1);
  box(0,.435,.327,width-.07,.102,.045,0x614739);
  box(0,.42+height*.5,-.265,width,height,.096,0xe3ae71,1);
  for(let s of [-1,1])box(s*(width/2-.034),.42+height/2,0,.061,height,.65,0xf4c788,1);
  let dh=height/rows;
  for(let j=0;j<rows;j++){
   let yy=.48+j*dh;
   box(0,yy,0,width,.049,.67,0xffe3ac,1);
   box(0,yy-.025,.342,width,.103,.035,kind===1?0xcb7549:0xb9703e,1);
   box(0,yy+.016,.359,width-.057,.028,.009,0xffe1a0);
   for(let k=0;k<width/.39-1;k++)box(-width*.5+.25+k*.39,yy-.022,.362,.194,.05,.009,k%3?0xfff0ce:0xffcb44);
   if(kind===1){
    if(j===rows-1){
     for(let i=0;i<Math.floor((width-.12)/.247);i++)onigiri(-width/2+.19+i*.247,yy+.032,.185);
    }else{
     for(let i=0;i<Math.floor((width-.1)/.317);i++)bento(-width/2+.211+i*.317,yy+.035,.16,i+j);
    }
   }else{
    let n=Math.floor((width-.17)/.177);
    for(let k=0;k<n;k++){
     let xx=-width*.5+.156+k*(width-.32)/(n-1),idx=(Math.floor(k/2)+j*3+kind)%10;
     if(kind===2)drink(xx,yy+.028,.217,idx,.99);
     else pack(xx,yy+.026,.219,.151,R(.211,Math.max(.228,dh-.081)),productCols[idx],k+j);
    }
   }
  }
  box(0,.445+height,0,width,.086,.658,0xffd196,1);
  if(height>1.2)for(let j=0;j<Math.floor(width/.3);j++)box(-width*.5+.2+j*.288,.56+height,.098,.228,.151,.316,pick(productCols),1);
 });
}
function fridge(x,z,w,n){
 at(x,0,z,0,()=>{
  box(0,1.596,0,w,2.45,.77,0x749d9a,2);
  box(0,1.616,.383,w-.116,2.15,.06,0xc4efda);
  box(0,2.75,.388,w,.34,.12,0x388780,1);
  panel(labels[1],0,2.758,.457,Math.min(2.65,w-.13),.273);
  for(let k=0;k<n;k++){
   let bw=w/n,xx=-w/2+bw*(k+.5);
   box(xx,1.59,.432,bw-.083,1.995,.04,0x9bd1c3,1);
   for(let j=0;j<5;j++){
    let y=.62+j*.376;
    box(xx,y,.55,bw-.065,.047,.26,0xeafad6,1);
    for(let i=0;i<Math.floor((bw-.08)/.151);i++)drink(xx-bw/2+.137+i*.153,y+.026,.58,(i+j*3+k)%10,.98);
    box(xx,y,.694,bw-.07,.046,.017,0xfff1bb);
   }
   glass(xx,1.576,.714,bw-.067,2.054);
   box(xx-bw*.5+.036,1.594,.734,.065,2.115,.07,0x466364,1);
   box(xx+bw*.4,1.57,.782,.031,.44,.048,0xe2dbbf);
   box(xx,2.496,.743,bw-.09,.046,.044,0xffffdb);
  }
  box(w*.5-.031,1.6,.746,.069,2.11,.064,0x415c65,1);
  box(0,.489,.511,w,.19,.42,0x587273,1);
 });
}
fridge(-2.18,-4.963,5.54,5);
rack(-3.936,-2.935,3.62,1.59,4,0);
rack(-3.936,-1.169,3.62,1.4,4,0);
rack(-3.923,.994,3.71,1.016,3,1);
rack(.831,-2.86,2.74,1.55,4,2);
rack(2.773,-1.307,2.51,1.19,3,0,PI/2);
at(-5.563,0,-1.91,PI/2,()=>rack(0,0,4.74,1.95,5,0));
box(1.965,1.53,-5.36,1.42,2.364,.096,0x977653,2);
box(1.965,1.492,-5.298,1.272,2.25,.08,0xb8aa89,1);
panel(labels[5],1.965,2,-5.25,.97,.191);
box(2.426,1.47,-5.215,.056,.284,.082,0x78644b);
box(1.347,.657,-1.687,1.405,.585,.894,0xe3d4ae,2);
box(1.347,1.01,-1.687,1.45,.14,.956,0xc5e3d6,1);
for(let k=0;k<2;k++){
 box(.994+k*.701,1.092,-1.687,.626,.042,.825,0x81b7af,1);
 for(let i=0;i<3;i++)box(.995+k*.701,1.119,-1.994+.283*i,.52,.013,.205,pick([0xe3ac65,0xee856a,0x98c679]),1);
}
box(1.346,.844,-1.232,1.397,.122,.022,0x3b9c9b);
function hanging(x,y,z,w,t){
 for(let s of [-1,1])stick([x+s*w*.38,y+.16,z],[x+s*w*.38,3.29,z],.011,0x856341);
 box(x,y,z,w,.343,.117,0xf8e9b8,1);panel(labels[t],x,y,z+.063,w-.047,.294);
}
hanging(-3.846,2.685,.49,2.292,0);hanging(-3.43,2.682,-2.15,1.985,2);
hanging(1.445,2.772,-.162,1.915,3);
at(3.031,0,-1.414,PI/2,()=>hanging(0,2.67,0,1.794,4));
box(1.612,.83,.814,2.677,.966,.814,0xbd7a47,2);
box(1.612,.838,1.218,2.576,.778,.044,0xd99a62,1);
for(let i=0;i<9;i++)box(.417+i*.298,.84,1.247,.018,.754,.017,0xaa6640);
box(1.612,1.35,.812,2.788,.134,.93,0xffe7b9,2);
box(1.612,1.254,1.286,2.783,.094,.035,0x80543d);
for(let i=0;i<3;i++)panel(posters[[5,1,2][i]],.955+i*.632,.855,1.263,.433,.61);
at(.897,1.42,.81,0,()=>{
 box(0,.036,0,.631,.082,.415,0x716456,1);
 box(0,.149,-.052,.107,.25,.102,0x544e45);
 box(0,.292,-.048,.544,.317,.097,0x414b4e,1,0,-.18);
 box(0,.294,.008,.465,.252,.019,0x83c4b8,0,0,-.18);
 for(let i=0;i<3;i++)box(-.093,.325-i*.061,.025,.19,.022,.012,0xe8f1c7);
 box(.259,.098,.088,.174,.125,.19,0xcfc3a0,1);
});
at(2.487,1.42,.698,0,()=>{
 box(0,.388,0,.569,.755,.509,0x574a40,2);
 box(0,.448,.255,.499,.52,.055,0x3b3b38,1);
 box(0,.543,.291,.299,.116,.034,0x72aba2,1);
 box(0,.137,.321,.431,.051,.166,0xab9c78);
 for(let x of [-.104,.104]){
  cyl(x,.326,.318,.028,.111,0xbfb493);
  cyl(x,.219,.338,.063,.127,0xe8d4a6,'pot');
 }
 box(0,.788,0,.537,.065,.475,0xd6b780,1);
});
at(1.719,1.42,.911,0,()=>{
 box(0,.055,0,.655,.109,.498,0x8d7356,1);
 box(0,.125,0,.605,.061,.443,0xf2b45a);
 for(let k=0;k<3;k++)for(let j=0;j<2;j++)ball((k-1)*.174,.181,(j-.5)*.185,.079,.064,.073,pick([0xffde96,0xd28948,0xffefc6]),'peb');
 for(let x of [-.3,.3])box(x,.276,-.207,.034,.388,.037,0x926b47);
 box(0,.477,0,.661,.058,.478,0xdf8552,1);
 glass(0,.302,.22,.607,.288);
});
at(2.65,0,-1.386,PI/2,()=>{
 for(let j=0;j<2;j++)for(let i=0;i<6;i++){
  let x=-.98+i*.39;
  box(x,1.5+j*.339,.395,.344,.393,.07,0xf1dcb3,1,0,-.1);
  panel(posters[(i+j*2)%7],x,1.5+j*.339,.438,.32,.37,0,-.1);
 }
 for(let j=0;j<2;j++)box(0,1.339+j*.339,.454,2.459,.067,.046,0x966946,1);
});
const frame=0x385266,frameHi=0xb3cad0;
function mullion(x,z,h=2.967,y=1.83){
 box(x,y,z,.092,h,.125,frame,2);
 box(x-.012,y,z+.066,.038,h-.022,.018,frameHi);
}
function windowRun(a,b,z,breaks){
 let w=b-a;
 box((a+b)/2,.463,z,w,.264,.175,0xb7b6a5,1);
 box((a+b)/2,.611,z,w,.085,.209,0x415367,1);
 box((a+b)/2,.654,z+.047,w,.027,.151,0xd7d5bd);
 box((a+b)/2,3.178,z,w,.216,.137,frame,1);
 box((a+b)/2,3.1,z+.07,w,.038,.033,frameHi);
 box((a+b)/2,2.779,z,w,.059,.097,0x57717a,1);
 box((a+b)/2,1.033,z+.054,w,.035,.027,0x658482);
 let list=[a,...breaks,b];
 for(let i=1;i<list.length;i++)glass((list[i]+list[i-1])/2,1.861,z+.027,list[i]-list[i-1]-.058,2.404);
 for(let x of list)mullion(x,z);
}
windowRun(-6.04,-2.13,1.903,[-4.694,-3.401]);
windowRun(.059,3.393,1.903,[1.696]);
at(3.401,0,-.444,PI/2,()=>windowRun(-2.335,2.335,0,[-.805,.761]));
for(let x of [-6.045,3.398])box(x,1.855,1.883,.156,3.114,.16,0x658393,2);
box(-1.035,.34,1.956,2.219,.083,.445,0xb8bbc0,1);
box(-1.035,.39,1.977,2.219,.032,.181,0x6c7d83);
box(-1.035,3.068,1.945,2.257,.306,.221,0x49616e,1);
box(-1.035,3.084,2.064,2.179,.17,.034,0x9fb7bc,1);
box(-1.035,3.034,2.109,.32,.097,.089,0x283d4d,1);
ball(-1.035,3.036,2.159,.038,.021,.013,0x60fff2);
const autoTex=canvas(256,96,(c,w,h)=>{
 rect(c,0,0,w,h,'#fffde5');text(c,'自動ドア',128,47,41,'#27776c');
});
const doors=[];
for(let side of [-1,1]){
 let group=new T.Group();group.position.set(-1.035+side*.535,0,2.036);world.add(group);doors.push({group,side});
 on(group,()=>{
  glass(0,1.664,0,1.005,2.488);
  for(let x of [-.521,.521]){
   box(x,1.659,0,.052,2.519,.074,0x486371,1);
   box(x-.006,1.659,.039,.023,2.504,.012,0xc7d4cb);
  }
  for(let y of [.458,2.879])box(0,y,0,1.08,.105,.081,0x617e84,1);
  box(0,.491,.043,1.02,.034,.018,0xc5d2c9);
  box(0,1.349,.043,1.02,.075,.012,0x43bba0);
  box(0,1.297,.044,1.02,.022,.012,0xffbe66);
  panel(autoTex,0,1.363,.052,.439,.133);
  box(side*.333,1.367,.058,.098,.098,.009,0xe77146,0,.785);
  box(-side*.409,1.744,.069,.035,.349,.061,0xb9ccc3,1);
 });
}
for(let [x,k,y,w] of [[-3.953,0,2.276,.564],[-2.795,2,2.47,.464],[.494,1,2.496,.425],[2.775,5,2.368,.514]]){
 panel(posters[k],x,y,1.987,w,w*1.38);
}
at(3.477,0,-.534,PI/2,()=>{
 panel(posters[6],-.22,2.281,0,.55,.747);
 panel(posters[3],1.565,1.853,0,.425,.593);
});
const matTex=canvas(512,224,(c,w,h)=>{
 rect(c,0,0,w,h,'#293e50');rect(c,8,8,w-16,h-16,'#38616a');
 for(let i=0;i<40;i++)rect(c,i*13,14,2,h-28,'#2d535e');
 text(c,'いらっしゃいませ',263,111,42,'#c3c7a0');
});
box(-1.035,.214,2.454,2.19,.058,.924,0x283c4c,1);
flat(matTex,-1.035,.246,2.454,2.13,.868);
box(cx,3.361,-1.687,10.036,.167,8.087,0x354966,2);
box(cx,3.369,-1.683,9.957,.107,8.047,0x80999e);
box(cx,3.299,2.121,9.718,.049,.378,0xffedb1,1);
box(3.635,3.3,-1.687,.338,.048,7.701,0xffe9af,1);
for(let x=-5.884;x<3.4;x+=1.243){
 box(x,3.257,2.167,.782,.046,.137,0xfffbd4);
 glow(x,3.214,2.214,1.43,.738,0xffc576,.23);
}
box(cx,3.907,-1.694,9.967,.981,8.015,0x2c5264,2);
box(cx,3.936,2.329,9.971,.925,.11,0x148988,1);
const mainSign=panel(signTex,cx,3.936,2.389,9.84,.859);
const signMat=mainSign.material;
for(let y of [3.453,4.418]){
 box(cx,y,2.366,10.052,.065,.14,0x2b465b,2);
 box(cx,y+.016,2.438,9.966,.018,.019,0x7db6c7);
}
for(let x of [-6.28,3.631])box(x,3.94,2.379,.076,.965,.119,0x435e73,1);
for(let side of [-1,1]){
 at(side>0?3.674:-6.326,0,-1.692,side*PI/2,()=>{
  box(0,3.935,0,8.071,.931,.095,0x198a89,1);
  panel(sideSignTex,0,3.938,.053,7.97,.852);
  for(let y of [3.453,4.418])box(0,y,.046,8.098,.065,.108,0x3f5b70,2);
  for(let x of [-3.969,3.969])box(x,3.936,.043,.064,.928,.097,0x567386,1);
 });
}
at(cx,0,-5.72,PI,()=>{
 box(0,3.918,0,9.956,.95,.113,0x526b80,2);
 box(0,3.646,.082,9.91,.124,.051,0x1bb7aa);
 box(0,3.558,.084,9.91,.043,.052,0xffbd60);
});
for(let x of [-5.34,-3.37,-1.38,.64,2.609])glow(x,3.889,2.494,3.14,1.62,0x4fead4,.125);
glow(-1.29,3.934,2.515,5.5,1.37,0xffedab,.155);
for(let z of [-4.2,-1.91,.48])glow(3.771,3.891,z,2.65,1.44,0x4ee7e5,.124);
box(cx,4.455,-1.68,10.126,.128,8.178,0x334861,2);
box(cx,4.532,-1.68,10.026,.071,8.106,0x8da1b3,1);
flat(roofTex,cx,4.572,-1.68,9.809,7.932);
for(let z of [-5.665,2.302]){
 box(cx,4.642,z,9.987,.197,.132,0x6b8099,2);
 box(cx,4.754,z,10.028,.053,.178,0x9aafbc,1);
}
for(let x of [-6.268,3.617]){
 box(x,4.646,-1.683,.13,.199,8.038,0x6b8099,2);
 box(x,4.754,-1.687,.182,.053,8.093,0x92a9bc,1);
}
for(let z of [-5.43,2.04])box(cx,4.603,z,9.615,.068,.165,0x485c78,1);
for(let x of [-6.018,3.373])box(x,4.609,-1.702,.156,.07,7.53,0x485c78,1);
function condenser(x,y,z,w=1.54,angle=0){
 at(x,y,z,angle,()=>{
  for(let xx of [-w*.34,w*.34])box(xx,.074,0,.154,.147,.829,0x394d66,1);
  box(0,.607,0,w,.976,.727,0x91a3b2,2);
  box(0,1.107,0,w+.044,.068,.774,0xb0bcc6,1);
  box(0,.601,.371,w-.094,.826,.039,0x71869b,1);
  cyl(-w*.143,.605,.411,.376,.068,0x344661,'fine',PI/2);
  for(let i=0;i<5;i++){
   let a=i*TAU/5;
   ball(-w*.143+.17*Math.cos(a),.605+.17*Math.sin(a),.447,.176,.074,.023,0x506580,'peb',a+.39);
  }
  for(let i=0;i<4;i++)ring(-w*.143,.604,.474,.134+.075*i,0x8192a4,true);
  for(let i=0;i<8;i++){let a=i*PI/8,dx=.351*Math.cos(a),dy=.351*Math.sin(a);stick([-w*.143-dx,.604-dy,.484],[-w*.143+dx,.604+dy,.484],.007,0x9aafbc)}
  cyl(-w*.143,.604,.493,.066,.028,0x9eafbc,'cyl',PI/2);
  for(let j=0;j<8;j++)box(w*.291,.343+j*.056,.41,w*.249,.027,.031,0x425873);
  box(w*.291,.923,.414,.222,.072,.023,0xc0d4d7,1);
 });
}
shadow(-3.595,4.583,-3.554,4.78,2.04,.85);
condenser(-4.405,4.59,-3.49,1.657);
condenser(-2.626,4.59,-3.49,1.657);
for(let k=0;k<3;k++)path([[-1.783,5.023+k*.093,-3.6],[-1.391+k*.13,5.023+k*.093,-3.6],[-1.3+k*.13,4.739,-3.6],[-1.3+k*.13,4.683,-4.624],[2.577,4.683,-4.624],[2.577,4.684,-2.11]],.043,0x94a8b6);
for(let x of [.557,1.469]){
 shadow(x,4.584,-2.735,1.552,1.269,.7);
 cyl(x,4.679,-2.735,.434,.199,0x5f758c,'fine');
 cyl(x,4.808,-2.735,.33,.17,0x8296a8,'fine');
 cyl(x,4.93,-2.735,.438,.106,0xa6b6c0,'fine');
 cyl(x,4.988,-2.735,.358,.047,0xb0c2c9,'fine');
}
box(1.451,4.672,-.344,2.243,.164,1.215,0x465c75,2);
box(1.451,4.772,-.344,2.169,.075,1.141,0x8094a8,1);
for(let i=0;i<7;i++)box(.492+i*.318,4.825,-.344,.042,.052,1.102,0x526d88);
for(let x of [-5.731,3.037]){
 for(let z of [-4.742,1.153]){
  cyl(x,4.632,z,.102,.089,0x374b60);ring(x,4.68,z,.072,0x8c9fb0,true,0,PI/2);
 }
}
at(3.772,.192,-4.113,PI/2,()=>{
 condenser(0,0,0,1.61);
 condenser(0,1.193,0,1.61);
 for(let x of [-.832,.832])for(let h of [.06,1.23,2.438])box(x,h,0,.057,.075,.929,0x41546b,1);
 for(let x of [-.834,.834])box(x,1.262,.343,.061,2.508,.061,0x4a5e76,1);
});
for(let z of [-5.278,-2.901])path([[3.54,.201,z],[3.54,3.101,z],[3.687,3.304,z],[3.687,3.43,z]],.069,0x7892a5);
at(cx,0,-5.714,PI,()=>{
 box(2.51,1.524,0,1.425,2.646,.126,0x405368,2);
 box(2.51,1.55,.077,1.266,2.451,.074,0x75899c,1);
 for(let i=0;i<5;i++)box(2.51,.569+i*.064,.134,.738,.027,.035,0x3b5268);
 box(2.987,1.42,.148,.079,.3,.084,0xb1bec3);
 panel(labels[5],2.51,2.072,.126,.866,.166);
 box(2.51,2.997,.269,1.744,.143,.71,0x52687e,2);
 box(2.51,2.911,.434,.87,.06,.178,0xffdc9e);
 glow(2.51,2.809,.416,1.841,1.5,0xffbe64,.23);
 box(-.611,1.558,.055,1.655,1.24,.148,0x415872,2);
 box(-.611,1.567,.14,1.51,1.093,.032,0xad9675);
 for(let i=0;i<3;i++)panel(posters[[3,4,2][i]],-1.098+.484*i,1.59,.161,.398,.624);
 for(let i=0;i<3;i++){
  box(-3.041+i*.475,1.699,.128,.413,.692,.283,0x8291a4,2);
  box(-3.041+i*.475,1.783,.278,.268,.209,.025,0x3e536b,1);
  path([[-3.041+i*.475,1.364,.158],[-3.041+i*.475,.764,.158],[-3.337,.764,.158],[-3.337,.207,.158]],.026,0x526881);
 }
});
for(let i=0;i<3;i++){
 let x=-.72+i*.824;
 box(x,.674,-6.574,.761,.93,.929,[0x526e82,0x3b7d7a,0x506283][i],2);
 box(x,1.155,-6.574,.824,.119,.985,0x86a3a8,1);
 for(let k=0;k<4;k++)box(x-.25+k*.172,.687,-7.043,.035,.637,.034,0x769199);
 for(let s of [-1,1])cyl(x+s*.265,.251,-6.794,.076,.064,0x1d2c3e,'cyl',0,PI/2);
}
for(let x of [-5.26,-4.339])for(let j=0;j<2;j++){
 box(x,.42+j*.485,-6.393,.834,.468,.661,j?0x55758c:0x667e87,2);
 for(let i=0;i<5;i++)box(x-.301+i*.146,.42+j*.485,-6.732,.069,.292,.019,0x314760);
}
const vendingHeader=canvas(512,138,(c,w,h)=>{
 rect(c,0,0,w,h,'#be3041');text(c,'Soda!',256,71,100,'#fff4da',900);
});
function vending(){
 at(-5.384,.192,2.427,0,()=>{
  shadow(0,.003,.038,2.113,1.283,.92);
  for(let x of [-.493,.493])box(x,.069,0,.224,.132,.665,0x26384d,1);
  box(0,1.256,0,1.347,2.403,.783,0xb52e42,2);
  box(0,1.291,.39,1.255,2.294,.083,0xe34c54,1);
  box(0,1.665,.434,1.152,1.294,.037,0x5b3443,2);
  box(0,1.665,.461,1.081,1.209,.023,0xb7f1e7);
  for(let j=0;j<3;j++){
   let y=1.104+j*.39;
   box(0,y,.501,1.088,.086,.119,0xf3dbaa,1);
   for(let i=0;i<7;i++){
    let x=-.454+i*.151;
    drink(x,y+.047,.516,(i+j*3)%10,.925);
    box(x,y+.009,.572,.081,.023,.017,i%4===0?0xfe605a:0x2f9f95);
   }
   box(0,y+.342,.545,1.075,.028,.04,0xe6fff0);
  }
  for(let x of [-.552,.552])box(x,1.681,.521,.036,1.218,.03,0xfff4c1);
  box(-.163,.775,.456,.789,.329,.071,0xa12537,1);
  panel(vendingHeader,-.164,.776,.498,.744,.245);
  box(.459,.764,.47,.25,.443,.076,0x303f52,1);
  box(.459,.863,.516,.175,.075,.028,0x54bfaa);
  cyl(.459,.725,.52,.065,.04,0x9aadaa,'cyl',PI/2);
  box(.459,.613,.528,.158,.031,.031,0xffbc5f);
  box(0,.336,.451,1.025,.269,.072,0x8d3043,1);
  box(0,.336,.497,.836,.184,.042,0x263349,2);
  box(0,.392,.522,.765,.027,.026,0x627b88);
  box(-.681,1.209,0,.029,2.211,.664,0xd3414c,1);
  at(.688,1.237,0,PI/2,()=>panel(vendingHeader,0,0,0,.637,.221));
  glow(0,1.707,.604,1.897,1.81,0x8cefff,.23);
 });
}
vending();
const binTex=canvas(256,110,(c,w,h)=>{rect(c,0,0,w,h,'#edf3d9');text(c,'リサイクル',128,56,32,'#277777')});
for(let i=0;i<2;i++){
 let x=-4.278+i*.594;
 shadow(x,.191,2.508,.902,.861);
 box(x,.603,2.51,.541,.827,.59,i?0x7fb4b1:0x7394a5,2);
 box(x,.98,2.512,.566,.21,.627,i?0x4f9797:0x4d728c,1,0,.125);
 box(x,1.043,2.764,.353,.143,.097,0x233d51,1,0,.125);
 panel(binTex,x,.736,2.811,.407,.174);
 box(x,.284,2.82,.388,.049,.022,0x476777);
}
at(-2.722,.19,2.393,0,()=>{
 shadow(0,.003,.103,1.293,.862);
 box(0,.124,0,.71,.118,.496,0x354d62,1);
 for(let x of [-.301,.301])for(let z of [-.204,.204])stick([x,.126,z],[x,.587,z],.022,0x879dab);
 for(let y of [.312,.573])for(let z of [-.209,.209])box(0,y,z,.672,.032,.034,0xb9c8c8);
 for(let j=0;j<5;j++){
  let x=-.261+j*.124,z=j%2?.097:-.064;
  at(x,0,z,0,()=>{
   cyl(0,.496,0,.064,.67,[0x57839d,0xe67657,0x80b5bd,0x354d6f,0xb595a2][j],'pot');
   stick([0,.149,0],[0,1.057,0],.015,0x7d8e9b);
   arc(.058,1.062,0,.057,0,PI,.018,j%2?0xd3ab73:0x3b4759,7);
   stick([.115,1.063,0],[.115,1.001,0],.018,0x3b4759);
  },R(-.15,.15));
 }
});
const boardTex=canvas(384,512,(c,w,h)=>{
 rect(c,0,0,w,h,'#83583f');rect(c,14,14,w-28,h-28,'#284960');
 rect(c,23,23,w-46,h-46,'#294751');text(c,'本日のおすすめ',192,71,37,'#fff1be');
 line2(c,47,111,337,111,'#e7cf92',3);
 circle(c,189,242,107,'#fbdfa1');circle(c,189,242,92,'#cf8543');
 for(let i=0;i<10;i++){let t=TAU*i/10;circle(c,189+Math.cos(t)*61,242+Math.sin(t)*55,21,i%2?'#fff0bd':'#e9be72')}
 text(c,'おでん',192,387,56,'#fff1c4');text(c,'あったかい！',192,447,27,'#8be8ce');
});
at(.44,.188,2.709,-.141,()=>{
 shadow(0,.003,0,1.254,.976);
 for(let xx of [-.314,.314]){
  stick([xx,.017,.29],[xx,1.149,-.044],.041,0x8c5d43);
  stick([xx,.017,-.358],[xx,1.149,-.044],.041,0x92674b);
  stick([xx,.403,-.235],[xx,.403,.165],.014,0xc29d6f);
 }
 box(0,.653,.109,.735,1.003,.083,0xb58051,2,0,-.282);
 panel(boardTex,0,.655,.159,.667,.937,0,-.282);
});
function bicycle(){
 at(2.125,.202,2.846,-.108,()=>{
  shadow(0,.003,0,2.733,.714,.94);
  const tire=0x1a293b,metal=0xa7b5bc,paint=0xf2b657;
  for(let x of [-.706,.706]){
   ring(x,.424,0,.399,tire);ring(x,.424,0,.355,metal,true);
   for(let i=0;i<14;i++){
    let a=TAU*i/14;
    stick([x,.424,0],[x+.347*Math.cos(a),.424+.347*Math.sin(a),i%2?.013:-.013],.0056,0x8299a9);
   }
   cyl(x,.424,0,.05,.133,0x5f7385,'cyl',PI/2);
   arc(x,.424,0,.451,.175*PI,.946*PI,.024,0xb8c3bf,14);
  }
  for(let z of [-.064,.064]){
   path([[-.704,.424,z],[-.06,.418,z],[-.256,.993,z],[-.704,.424,z]],.026,paint);
   path([[.704,.424,z],[.54,.784,z],[.44,1.136,z]],.024,paint);
  }
  path([[-.101,.432,0],[.17,.512,0],[.503,.957,0]],.046,paint);
  path([[-.227,.758,0],[.102,.683,0],[.467,1.046,0]],.028,paint);
  stick([-.262,.903,0],[-.278,1.123,0],.029,metal);
  ball(-.305,1.137,0,.194,.059,.107,0x473b3b,'peb');
  stick([.46,1.062,0],[.398,1.316,0],.026,metal);
  path([[.398,1.316,0],[.33,1.357,.195],[.209,1.364,.245]],.021,metal);
  path([[.398,1.316,0],[.33,1.357,-.195],[.209,1.364,-.245]],.021,metal);
  for(let z of [-1,1])stick([.326,1.357,z*.195],[.191,1.362,z*.254],.028,0x394252);
  ring(-.06,.419,.086,.143,0x9c9c8c);
  ring(-.705,.424,.085,.07,0x859297);
  stick([-.705,.494,.085],[-.057,.56,.085],.013,0x49515b);
  stick([-.705,.354,.085],[-.057,.28,.085],.013,0x49515b);
  stick([-.06,.419,.1],[.044,.324,.116],.015,metal);
  box(.046,.324,.148,.12,.035,.097,0x344358,1);
  stick([-.06,.417,-.036],[-.286,.016,-.214],.019,0x46576a);
  for(let z of [-.103,.103]){
   path([[-.705,.449,z],[-.91,.92,z],[-.45,.92,z],[-.705,.449,z]],.015,metal);
   stick([-.993,.921,z],[-.371,.921,z],.018,0x627588);
  }
  for(let i=0;i<5;i++)stick([-.93+i*.123,.921,-.106],[-.93+i*.123,.921,.106],.011,metal);
  box(-.977,.864,0,.069,.093,.134,0xcf5645,1);
  const bc=0x52667b;
  for(let y of [.907,1.039,1.222]){
   let dx=y>1.2?.229:.186,dz=y>1.2?.194:.152;
   path([[.788-dx,y,-dz],[.788+dx,y,-dz],[.788+dx,y,dz],[.788-dx,y,dz],[.788-dx,y,-dz]],.013,bc);
  }
  for(let i=0;i<6;i++){
   let x=-.183+i*.073;
   for(let k of [-1,1])stick([.788+x,.907,k*.15],[.788+x*1.24,1.222,k*.194],.008,bc);
  }
  for(let k of [-1,1])for(let j=0;j<4;j++)stick([.788+k*.186,.907,-.143+j*.095],[.788+k*.229,1.222,-.19+j*.126],.009,bc);
  stick([.705,.454,0],[.86,.911,0],.017,metal);
  cyl(.978,.827,0,.058,.106,0xd1c8a6,'cyl',0,PI/2);
 });
}
bicycle();
function flowers(x,z,w,d,n,col=0x875e59){
 at(x,.189,z,0,()=>{
  shadow(0,.004,0,w*1.54,d*1.7,.86);
  box(0,.197,0,w,.369,d,col,2);
  box(0,.391,0,w+.058,.082,d+.055,0xb08b79,1);
  box(0,.435,0,w-.051,.026,d-.066,0x393f48);
  for(let i=0;i<n;i++){
   let a=R(-w*.45,w*.45),b=R(-d*.39,d*.39),h=R(.594,.897);
   stick([a,.438,b],[a,h,b],.015,0x42755e);
   for(let j=0;j<4;j++){
    let r=TAU*j/4+R(-.5,.5);
    ball(a+Math.cos(r)*.117,h-.104+R(-.11,.055),b+Math.sin(r)*.087,.063,.19,.055,pick([0x306e62,0x438772,0x55977a,0x377c6c]),'leaf',Math.cos(r)*1.12,Math.sin(r)*1.02,r);
   }
   let cc=pick([0xb29ce1,0x808ed6,0x78a9dd,0xbf89c1,0x8185c5]);
   ball(a,h,b,.144,.113,.133,cc,'peb');
   for(let j=0;j<6;j++){
    let r=TAU*j/6;
    ball(a+.102*Math.cos(r),h+.054,b+.089*Math.sin(r),.054,.048,.056,pick([cc,0xb2b4eb,0xd6acd8]),'peb');
   }
  }
 });
}
flowers(-6.563,2.483,.729,1.479,9,0x697d91);
flowers(-5.243,3.52,1.732,.432,9,0x657a8e);
flowers(3.765,2.496,.654,.724,6);
flowers(4.232,-.152,.525,1.494,9,0x536e80);
flowers(4.255,-5.978,.65,1.32,8,0x6c8194);
flowers(-7.18,-4.881,.824,1.916,12,0x607b82);
function rail(x,z,len,num,angle=0){
 at(x,0,z,angle,()=>{
  for(let i=0;i<=num;i++){
   let px=-len/2+i*len/num;
   box(px,.293,0,.191,.205,.186,0x445872,1);
   cyl(px,.676,0,.057,.846,0x91a9b9);
   cyl(px,.414,0,.066,.133,0x4c6d82);
   cyl(px,1.056,0,.062,.112,0xc2d1d5);
   cyl(px,.944,0,.06,.101,0xffb649);
   ball(px,1.105,0,.063,.037,.063,0xc5d5d6);
   if(i<num){
    let nx=px+len/num;
    for(let yy of [.558,.987]){
     stick([px,yy,0],[nx,yy,0],.038,0x9fb6c5);
     for(let s of [.09,.91]){
      let m=px+(nx-px)*s;
      stick([m-.045,yy,0],[m+.045,yy,0],.041,0xe2b663);
     }
    }
    let mid=(px+nx)*.5;
    path([[px+.104,.97,0],[mid-.112,.587,0],[mid+.112,.587,0],[nx-.104,.97,0]],.018,0x7893ab);
   }
  }
 });
}
rail(-5.452,3.994,3.794,3);
rail(.862,3.994,1.415,1);
rail(4.685,-2.949,6.663,5,PI/2);
function bollard(x,z){
 shadow(x,.187,z,.518,.514,.77);
 cyl(x,.268,z,.117,.173,0x425872);
 cyl(x,.604,z,.086,.654,0xd08d3f);
 cyl(x,.802,z,.089,.108,0xffe5ad);
 cyl(x,.949,z,.094,.085,0xefa744);
 ball(x,.998,z,.092,.031,.092,0xffca75);
}
bollard(4.368,3.58);bollard(1.825,3.982);bollard(-3.282,3.984);
const tactile=canvas(128,128,(c,w,h)=>{
 rect(c,0,0,w,h,'#b99452');rect(c,3,3,122,122,'#dcb352');
 for(let j=0;j<5;j++)for(let i=0;i<5;i++){
  circle(c,18+i*23,20+j*23,7,'#ae853f');circle(c,18+i*23,17+j*23,7,'#f2ce73');
 }
});
for(let i=0;i<6;i++)flat(tactile,2.155+i*.345,.19,3.934,.342,.342);
for(let i=0;i<4;i++)flat(tactile,4.58,.19,2.148+i*.348,.342,.342);
for(let i=0;i<7;i++){
 let x=.41+i*.341;
 box(x,.187,3.564,.335,.011,.329,0xc49e57);
 for(let j=0;j<3;j++)box(x,.201,3.47+j*.096,.28,.018,.043,0xe1bf74);
}
const parkTex=canvas(256,256,c=>{
 c.strokeStyle='#c6d4da';c.lineWidth=9;
 c.beginPath();c.arc(128,128,110,0,TAU);c.stroke();
 text(c,'P',128,136,161,'#c6d4da',900);
});
on(land,()=>flat(parkTex,-5.284,.018,6.389,.944,.944,0,true,.68));
function coneMark(x,z){
 at(x,.185,z,0,()=>{
  shadow(0,.006,0,.738,.701,.8);
  box(0,.035,0,.407,.068,.407,0x283c52,1);
  box(0,.08,0,.322,.05,.322,0xc9533f,1);
  const g=new T.CylinderGeometry(.034,.156,.533,12);
  attach(new T.Mesh(g,new T.MeshBasicMaterial({color:0xe36747})),matrix(0,.359,0));
  for(let j=0;j<2;j++){
   let g2=new T.CylinderGeometry(.101-j*.031,.12-j*.031,.083,12);
   attach(new T.Mesh(g2,new T.MeshBasicMaterial({color:0xe9d9bd})),matrix(0,.296+j*.138,0));
  }
  cyl(0,.625,0,.037,.019,0xb0433a);
 });
}
coneMark(-7.672,-.554);coneMark(-6.548,-6.998);coneMark(3.71,-6.996);
for(let z of [-4.81,-.753,1.624]){
 path([[-6.18,.207,z],[-6.18,2.906,z],[-6.256,3.145,z],[-6.256,3.384,z]],.056,0x506982);
 for(let y of [.446,1.822,2.737])box(-6.176,y,z,.144,.057,.167,0x8ca1b2,1);
}
at(-6.144,0,-2.544,-PI/2,()=>{
 box(0,1.585,0,2.467,1.681,.107,0x2c445c,2);
 box(0,1.585,.067,2.316,1.53,.044,0x998574,1);
 for(let j=0;j<2;j++)for(let i=0;i<4;i++){
  let xx=-.847+i*.563,yy=1.243+j*.693;
  panel(posters[[3,4,6,2,0,5,1,3][j*4+i]],xx,yy,.097,.431,.599);
  ball(xx,yy+.266,.103,.022,.022,.012,0xe6c985);
 }
 box(0,2.49,.107,2.645,.108,.363,0x536d84,2);
 box(0,2.413,.245,1.93,.042,.075,0xffe8ae);
 glow(0,2.381,.275,2.199,1.049,0xffcd83,.19);
});
at(-6.157,0,.512,-PI/2,()=>{
 box(0,1.723,0,1.364,1.083,.183,0x546980,2);
 box(0,1.737,.102,1.252,.95,.056,0x8398a9,1);
 for(let i=0;i<2;i++){
  box(-.302+i*.604,1.724,.138,.566,.886,.031,0x72899e,1);
  for(let j=0;j<4;j++)box(-.302+i*.604,1.526+j*.046,.155,.41,.017,.017,0x42536a);
  box(-.302+i*.604,2.016,.159,.216,.07,.023,0xced1bb);
  path([[-.302+i*.604,1.159,.085],[-.302+i*.604,.58,.085],[-.43+i*.604,.419,.085],[-.43+i*.604,.205,.085]],.029,0x485b73);
 }
});
for(let x of [-7.745,-6.353]){
 for(let z=-7.4;z<1.8;z+=.91)box(x,.187,z,.033,.008,.72,0xa6b2b9);
}
for(let i=0;i<6;i++){
 let z=-7.638+i*.324;
 box(-3.862,.19,z,1.627,.014,.051,0xb4b5a7);
}
function pool(x,y,z,w,d,col,op,ang=0){
 let mat=new T.MeshBasicMaterial({map:glowMap,color:col,transparent:true,opacity:op,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false});
 let mesh=attach(new T.Mesh(planeG,mat),matrix(x,y,z,w,d,1,ang,0,-PI/2));mesh.renderOrder=1;return mesh;
}
on(land,()=>{
 pool(-1.234,.199,2.836,7.718,2.778,0xffb655,.32);
 pool(2.092,.197,2.561,3.212,2.43,0xffc779,.245);
 pool(-5.383,.198,3.117,2.718,1.993,0x60eaff,.36);
 pool(4.121,.198,-.742,1.632,4.476,0xffc575,.24);
 pool(-6.881,.194,-2.493,1.764,3.25,0xffc484,.169);
 pool(-3.861,.193,-6.597,3.151,2.138,0xffbd61,.21);
});
for(let x of [-5.671,-4.144,-2.638,-.955,.504,2.299]){
 glow(x,2.859,1.716,1.918,1.555,0xffba5e,.119);
}
for(let z of [-2.166,-.739,.944])glow(3.144,2.812,z,1.996,1.622,0xffb055,.121);
const atmTex=canvas(512,138,(c,w,h)=>{
 rect(c,0,0,w,h,'#d65346');rect(c,6,6,500,126,'#eb6750');
 text(c,'銀行  ATM',256,68,73,'#fff5d5',900);
});
const smallTowerTex=canvas(512,156,(c,w,h)=>{
 rect(c,0,0,w,h,'#127678');rect(c,6,6,500,144,'#fff5c9');
 text(c,'酒  ・  たばこ',256,81,56,'#246e69');
});
const towerGlows=[];
at(-7.173,.184,2.523,.161,()=>{
 shadow(0,.007,0,1.337,1.344,.9);
 box(0,.153,0,.598,.305,.598,0x64778b,2);
 box(0,.333,0,.475,.082,.475,0x3d546c,1);
 for(let x of [-.18,.18])for(let z of [-.18,.18])cyl(x,.398,z,.033,.064,0xaabfcd);
 box(0,2.973,0,.264,5.237,.265,0x344c60,2);
 box(-.055,2.747,.142,.067,4.701,.023,0x8398a9);
 for(let h of [.741,2.236,3.419,4.815])box(0,h,0,.295,.081,.296,0x7990a0,1);
 for(let y of [.611,1.033,1.455])box(0,y,.15,.26,.126,.032,0xe9b44e,1,-.17);
 box(0,5.327,0,1.695,2.125,.378,0x243f55,2);
 box(0,5.327,0,1.643,2.077,.406,0x6cb1af,1);
 box(0,6.421,0,1.775,.095,.485,0x7c98ad,2);
 box(0,4.231,0,1.751,.085,.458,0x415c73,2);
 for(let side of [-1,1]){
  at(0,0,side*.211,side===1?0:PI,()=>{
   panel(towerTex,0,5.329,0,1.614,2.032);
   towerGlows.push(glow(0,5.398,.081,3.061,3.255,0x77eddb,.182));
  });
 }
 for(let x of [-.825,.825]){
  box(x,5.342,0,.052,1.995,.341,0x42c4b8,1);
  box(x,4.73,0,.056,.061,.367,0xffcf59);
 }
 for(let j=0;j<2;j++){
  let y=3.869-j*.513;
  box(0,y,0,1.401,.456,.273,0x324c61,2);
  for(let s of [-1,1])panel(j?smallTowerTex:atmTex,0,y,s*.141,1.338,.396,s===1?0:PI);
 }
 glow(0,3.866,.198,2.036,.902,0xff633e,.217);
});
const roundLimit=canvas(256,256,c=>{
 circle(c,128,128,126,'#c94954');circle(c,128,128,102,'#e8efde');
 text(c,'30',128,135,118,'#344e75',900);
});
const crossing=canvas(256,256,(c,w,h)=>{
 rect(c,0,0,w,h,'#e1e5d8');rect(c,8,8,240,240,'#305a95');
 c.beginPath();c.moveTo(128,17);c.lineTo(235,225);c.lineTo(21,225);c.closePath();c.fillStyle='#e5ece5';c.fill();
 for(let i=0;i<4;i++)rect(c,67+i*33,198,23,11,'#42669a');
 for(let i=0;i<3;i++)rect(c,81+i*33,180,22,9,'#42669a');
 line2(c,128,61,128,151,'#3d6199',13);
 line2(c,90,108,128,62,'#3d6199',13);
 line2(c,166,108,128,62,'#3d6199',13);
});
const streetTex=canvas(768,184,(c,w,h)=>{
 rect(c,0,0,w,h,'#e4eddf');rect(c,8,8,w-16,h-16,'#285683');
 text(c,'月見坂 二丁目',384,70,76,'#f1f5e7');
 text(c,'Tsukimizaka    2 - chome',384,141,33,'#c8deeb',600);
});
const poleSticker=canvas(128,384,(c,w,h)=>{
 rect(c,0,0,w,h,'#eae6cb');rect(c,6,6,w-12,113,'#305c87');text(c,'月',64,63,69,'#d9eee9');
 text(c,'見',64,167,69,'#243d62');text(c,'坂',64,246,69,'#243d62');text(c,'2-7',64,333,48,'#284569');
});
const signalLamps=[];
function signal(x,y,z,angle=0,scale=1){
 at(x,y,z,angle,()=>{
  box(0,0,0,1.724*scale,.671*scale,.357*scale,0x23364b,2);
  box(0,0,.172*scale,1.653*scale,.596*scale,.092*scale,0x475d6c,1);
  for(let i=0;i<3;i++){
   let xx=(i-1)*.538*scale;
   cyl(xx,0,.239*scale,.239*scale,.061*scale,0x16293d,'fine',PI/2);
   cyl(xx,0,.278*scale,.201*scale,.035*scale,0x253444,'fine',PI/2);
   let mat=new T.MeshBasicMaterial({color:0x324451,toneMapped:false});
   attach(new T.Mesh(new T.CircleGeometry(.177*scale,28),mat),matrix(xx,0,.298*scale));
   let col=[0x43ffce,0xffbc46,0xff514a][i];
   let halo=glow(xx,0,.351*scale,1.212*scale,1.212*scale,col,.15);
   signalLamps.push({mat,halo,i,col,phase:angle!==0});
   arc(xx,0,.319*scale,.222*scale,.052*PI,.948*PI,.018*scale,0x758a97,13);
   for(let k=0;k<10;k++){
    let a=.18+(PI-.36)*(k+.5)/10;
    box(xx+.221*Math.cos(a)*scale,.221*Math.sin(a)*scale,.351*scale,.071*scale,.027*scale,.212*scale,0x304255,0,a-PI/2);
   }
  }
  for(let s of [-1,1])box(s*.784*scale,0,-.192*scale,.062*scale,.408*scale,.072*scale,0x53667a,1);
 });
}
const lampFlares=[];
function lantern(x,y,z,ang=0){
 at(x,y,z,ang,()=>{
  box(0,.042,0,.505,.184,.948,0x354d65,2);
  box(0,.141,-.031,.406,.094,.766,0x718498,1);
  box(0,-.045,0,.546,.051,1.027,0x8295a6,1);
  box(0,-.107,.008,.439,.092,.912,0xffe8ad,1);
  box(0,-.167,.008,.369,.049,.81,0xfff3c7);
  for(let i=0;i<4;i++)box(0,.201,-.272+i*.162,.302,.026,.03,0x465e79);
  lampFlares.push(glow(0,-.188,.026,2.812,2.647,0xffbc67,.344));
  glow(0,-.179,.058,1.009,.824,0xffebad,.625);
 });
}
at(4.565,0,1.317,0,()=>{
 shadow(0,.19,0,.879,.862,.91);
 box(0,.294,0,.466,.22,.48,0x4a6177,2);
 cyl(0,.506,0,.191,.344,0x455e73,'fine');
 cyl(0,1.054,0,.14,1.061,0x435b70,'fine');
 cyl(0,3.744,0,.095,5.462,0x627c91,'fine');
 for(let y of [.68,1.261,1.539,2.426,3.638,4.689,5.958,6.321])cyl(0,y,0,.127,.087,0x344e65);
 for(let y of [.817,1.049,1.281])cyl(0,y,0,.146,.117,0xe5ae50);
 panel(poleSticker,0,1.973,.104,.18,.539);
 path([[0,6.288,0],[0,6.558,.091],[0,6.69,.327],[0,6.722,.702],[0,6.722,1.207]],.076,0x536d86);
 stick([0,6.091,.071],[0,6.673,.763],.035,0x728da3);
 lantern(0,6.644,1.441);
 stick([.007,4.742,0],[2.451,4.742,0],.073,0x415970);
 stick([.019,5.199,0],[1.167,4.747,0],.038,0x688296);
 for(let x of [1.517,2.306])stick([x,4.723,0],[x,4.398,0],.044,0x60758b);
 signal(1.906,4.241,.039);
 box(1.895,3.684,.022,1.569,.382,.123,0x253e58,2);
 panel(streetTex,1.895,3.686,.088,1.521,.343);
 for(let xx of [1.349,2.469])stick([xx,3.813,0],[xx,4.001,0],.022,0x7f92a0);
 at(-.218,2.861,.074,-.148,()=>{
  cyl(0,0,0,.379,.082,0x556c84,'fine',PI/2);
  panel(roundLimit,0,0,.049,.744,.744,0,0,true);
 });
 stick([-.223,2.859,0],[.064,2.859,0],.035,0x526579);
 box(.113,1.881,-.096,.331,.494,.258,0x5d7489,1);
 box(.277,1.91,-.087,.026,.312,.19,0x43596f,1);
});
on(land,()=>{
 pool(5.157,.012,3.778,5.423,6.317,0xffbd6f,.316,-.144);
 pool(4.467,.203,2.501,2.732,3.603,0xffd08b,.231);
});
const signalPool=(()=>{
 let a;
 on(land,()=>{a=pool(6.461,.027,2.691,1.337,3.384,0xff5444,.184)});
 return a;
})();
at(-3.773,0,3.889,.022,()=>{
 cyl(0,.258,0,.122,.15,0x3c5067);
 cyl(0,1.285,0,.038,2.172,0x8095ac);
 for(let h of [.492,.722,.952])cyl(0,h,0,.042,.126,0xd5b177);
 box(0,2.172,0,.55,.55,.07,0x425e7b,2);
 panel(crossing,0,2.172,.038,.512,.512);
});
function wire(p,q,sag,r,col,sw=0,n=28){
 let pts=[];
 for(let i=0;i<=n;i++){
  let u=i/n,h=4*u*(1-u);
  pts.push([p[0]+(q[0]-p[0])*u,p[1]+(q[1]-p[1])*u-sag*h,p[2]+(q[2]-p[2])*u+sw*h]);
 }
 path(pts,r,col);
}
const poleA=[-7.326,8.024,-2.697],poleB=[4.285,7.663,-7.293];
function utility(p,side){
 let [x,h,z]=p;
 at(x,0,z,0,()=>{
  shadow(0,.19,0,1.167,1.135,.86);
  cyl(0,.293,0,.247,.222,0x44576e,'fine');
  cyl(0,.722,0,.192,1.024,0x52687e,'fine');
  cyl(0,h*.5+.093,0,.139,h-.188,0x78899b,'fine');
  cyl(0,h+.031,0,.146,.073,0x4a627b,'fine');
  for(let y of [.723,1.068,1.398,2.803,h-2.577,h-1.853,h-.829,h-.322])cyl(0,y,0,.155,.086,0x32485e);
  for(let j=0;j<4;j++)cyl(0,.501+j*.244,0,.199,.128,0xcda54e);
  panel(poleSticker,0,2.004,.147,.207,.621);
  box(0,h-.415,0,.178,.173,1.84,0x394f66,2);
  box(0,h-.34,0,.209,.039,1.924,0x8da0ae);
  for(let zz of [-.731,0,.731]){
   stick([0,h-.315,zz],[0,h+.098,zz],.037,0x2c4158);
   for(let j=0;j<3;j++)cyl(0,h-.219+j*.085,zz,.079,.051,0x9fb5bd);
   cyl(0,h+.046,zz,.061,.046,0x304661);
  }
  for(let s of [-1,1]){
   stick([0,h-1.153,0],[0,h-.459,s*.777],.033,0x435871);
   stick([s*.164,h-1.576,-.48],[s*.164,h-1.576,.48],.039,0x596e83);
  }
  box(0,h-1.524,0,.522,.105,1.121,0x394d63,1);
  for(let s of [-1,1]){
   cyl(0,h-1.412,s*.411,.073,.175,0x8da7b5);
   cyl(0,h-1.355,s*.411,.092,.034,0x485f75);
  }
  box(0,h-2.331,0,.558,.122,.636,0x3d5368,1);
  let tx=side*.379;
  cyl(tx,h-1.959,.041,.289,.794,0x627b91,'fine');
  for(let j of [-1,1])cyl(tx,h-1.959+j*.389,.041,.317,.081,0x8fa3ad,'fine');
  for(let j=0;j<4;j++)cyl(tx,h-2.187+j*.15,.041,.294,.027,0x405972,'fine');
  for(let j of [-1,1]){
   cyl(tx,h-1.466,.041+j*.141,.061,.184,0xb1c3c9);
   path([[tx,h-1.379,.041+j*.141],[tx,h-1.186,j*.259],[0,h-1.186,j*.398],[0,h-1.37,j*.411]],.019,0x223349);
  }
  box(-side*.182,h-2.832,.056,.239,.473,.319,0x4b6077,2);
  for(let i=0;i<3;i++)box(-side*.182,h-2.891+i*.046,.222,.161,.022,.021,0x95a3ab);
  path([[0,h-1.419,-.416],[-side*.202,h-1.105,-.416],[-side*.261,h-.702,-.208],[-side*.181,h-.435,-.112]],.018,0x24364a);
  for(let j=0;j<7;j++){
   let yy=3.025+j*.361;
   stick([-.182,yy,0],[.182,yy,0],.018,0x425970);
  }
 });
}
utility(poleA,1);utility(poleB,-1);
for(let j=-1;j<=1;j++){
 wire([poleA[0],poleA[1]+.088,poleA[2]+j*.731],[poleB[0],poleB[1]+.088,poleB[2]+j*.731],.686+.094*j,.017,0x18253a,.052*j,36);
}
for(let j of [-1,1]){
 wire([poleA[0],poleA[1]-1.315,poleA[2]+j*.411],[poleB[0],poleB[1]-1.315,poleB[2]+j*.411],.865+(j+1)*.047,.023,0x17263e,-.023*j,32);
}
wire([-7.339,5.437,-2.671],[-7.168,4.661,2.417],.432,.021,0x1b2c41,.026);
wire([-7.324,5.224,-2.756],[-6.238,4.181,-4.876],.372,.022,0x18283d);
wire([4.285,5.253,-7.293],[3.544,4.081,-5.373],.306,.023,0x1a2b42);
for(let j=0;j<2;j++){
 wire([4.285,6.234+j*.183,-7.28],[4.565,5.809+j*.16,1.317],.777+j*.128,.017,0x21334b,.041);
}
at(4.326,0,-6.943,PI/2,()=>{
 box(0,2.571,0,.659,.815,.204,0x39546e,2);
 box(0,2.572,.103,.57,.716,.027,0x55778c,1);
 for(let j=0;j<6;j++)box(0,2.41+j*.055,.126,.391,.023,.021,0x2d445d);
});
at(-7.325,0,-2.688,-PI/2,()=>{
 stick([0,5.237,0],[0,5.615,.543],.048,0x485f75);
 stick([0,5.605,0],[0,5.615,.641],.054,0x627c91);
 lantern(0,5.561,.352,PI/2);
});
on(land,()=>pool(-7.27,.194,-2.986,1.442,4.613,0xffbe70,.195));
const streetGlint=canvas(512,1024,(c,w,h)=>{
 for(let i=0;i<690;i++){
  let y=R(0,h),m=y/h,amp=Math.sin(m*PI);
  let x=w*.5+R(-1,1)*R(5,185)*(.34+amp*.66);
  let len=R(3,99)*(.39+.61*amp);
  let g=c.createLinearGradient(x-len*.5,0,x+len*.5,0);
  let a=R(.1,.74)*amp*(1-Math.min(1,Math.abs(x-256)/218));
  g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.4,`rgba(255,255,255,${a})`);g.addColorStop(1,'rgba(255,255,255,0)');
  rect(c,x-len*.5,y,len,R(.5,3.1),g);
 }
});
let streaks=[];
function glint(x,z,w,d,color,op,ry=0){
 let m=new T.MeshBasicMaterial({map:streetGlint,color,depthWrite:false,transparent:true,opacity:op,blending:T.AdditiveBlending});
 let a=attach(new T.Mesh(planeG,m),matrix(x,.021,z,w,d,1,ry,0,-PI/2));
 a.renderOrder=1;streaks.push([a,op,R(0,6.28)]);return a;
}
let signalStreak;
on(land,()=>{
 glint(-5.437,6.083,2.339,3.612,0x5cddff,.414,-.094);
 glint(-6.968,5.634,1.553,2.686,0xff8272,.308,.04);
 glint(-1.649,6.132,4.263,3.69,0xffbb6e,.279,-.042);
 glint(.621,6.206,2.182,3.466,0x6bffdc,.233,-.027);
 glint(4.851,5.826,1.15,3.876,0xffc472,.372,-.044);
 signalStreak=glint(6.434,3.72,1.18,5.082,0xff5143,.4,.028);
 glint(6.307,-2.624,2.554,5.255,0x5fccee,.205,.129);
});
for(let i=0;i<3;i++){
 let x=-5.743+i*.237;
 box(x,4.604,-.171,.111,.053,1.187,0x465c74,1);
 for(let j=0;j<4;j++)box(x,4.633,-.603+j*.278,.083,.015,.067,0x8599ae);
}
const roofWet=canvas(1024,768,c=>{
 for(let j=0;j<32;j++){
  let x=R(62,955),y=R(68,698),rx=R(21,101),ry=R(13,39);
  c.beginPath();
  for(let a=0;a<=40;a++){
   let t=a/40*TAU,r=1+.13*Math.sin(3*t+j)+.098*Math.cos(5*t+j*.5)+.038*Math.cos(13*t);
   c.lineTo(x+Math.cos(t)*rx*r,y+Math.sin(t)*ry*r);
  }
  c.closePath();c.fillStyle='rgba(35,63,99,.22)';c.fill();
  c.strokeStyle='rgba(166,198,218,.39)';c.lineWidth=1.25;c.stroke();
  for(let i=0;i<8;i++){
   let a=R(-.68,.68),b=R(-.6,.6);
   line2(c,x+a*rx,y+b*ry,x+(a+R(.04,.24))*rx,y+b*ry,'rgba(168,207,231,.31)',R(.5,1.7));
  }
 }
});
flat(roofWet,cx,4.579,-1.68,9.539,7.479,0,true,.83);
for(let i=0;i<19;i++){
 let x=-5.96+i*.526;
 box(x,4.784,2.289,.027,.007,.144,0x627f96);
}
for(let i=0;i<15;i++){
 let z=-5.356+i*.523;
 box(3.601,4.784,z,.149,.008,.032,0x69879a);
}
for(let x of [-6.222,3.637]){
 path([[x,3.377,2.283],[x,3.126,2.218],[x,3.008,2.061],[x,.445,2.061],[x,.292,2.202]],.054,0x435e74);
 for(let y of [.684,1.891,2.902])cyl(x,y,2.061,.073,.057,0x8ca1ad);
}
for(let x of [-5.608,-4.744,-3.283,-2.074,-.272,.919,1.733,2.641]){
 ball(x,3.309,2.362,.031,.05,.029,0xa3c9d2);
}
const outlineShadow=canvas(128,128,(c,w,h)=>{
 let g=c.createLinearGradient(0,0,0,128);
 g.addColorStop(0,'rgba(14,24,45,.75)');g.addColorStop(1,'rgba(14,24,45,0)');
 c.fillStyle=g;c.fillRect(0,0,w,h);
});
on(land,()=>{
 flat(outlineShadow,-1.33,.188,-5.956,9.54,.725,PI,true,.74);
 flat(outlineShadow,-6.421,.188,-1.846,7.474,.658,-PI/2,true,.78);
 flat(outlineShadow,3.706,.188,-1.969,7.092,.555,PI/2,true,.62);
 flat(outlineShadow,-4.144,.189,2.11,3.814,.425,0,true,.68);
 flat(outlineShadow,1.733,.189,2.11,3.232,.425,0,true,.58);
 flat(outlineShadow,-1.925,.013,4.398,12.097,.299,0,true,.69);
 flat(outlineShadow,5.051,.013,-2.236,11.421,.257,PI/2,true,.68);
});
flush();
const splashCenters=[];
function surfaceAt(x,z){
 if(x>=-6.367&&x<=3.731&&z>=-5.766&&z<=2.419)return 4.59;
 if(x<4.922&&z<4.256&&x+z<8.456)return .192;
 return .014;
}
function fallBatch(n,low,high,opacity,col,speed){
 let arr=new Float32Array(n*6),color=new Float32Array(n*6),data=[];
 let g=new T.BufferGeometry(),pos=new T.BufferAttribute(arr,3);
 pos.setUsage(T.DynamicDrawUsage);g.setAttribute('position',pos);
 const a=C(col);
 for(let i=0;i<n;i++){
  let x=R(-7.97,7.97),z=R(-7.97,7.97),bottom=surfaceAt(x,z),ceil=R(8.7,11.9);
  let len=R(low,high),v=R(.79,1.23)*speed;
  let item={x,z,bottom,ceil,y:R(bottom,ceil),len,v,s:R(.65,1.36)};
  data.push(item);
  let br=R(.51,1.15),k=i*6;
  color[k]=a.r*.19*br;color[k+1]=a.g*.21*br;color[k+2]=a.b*.26*br;
  color[k+3]=a.r*br;color[k+4]=a.g*br;color[k+5]=a.b*br;
 }
 g.setAttribute('color',new T.BufferAttribute(color,3));
 let m=new T.LineBasicMaterial({vertexColors:true,transparent:true,opacity,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false});
 let mesh=new T.LineSegments(g,m);mesh.frustumCulled=false;mesh.renderOrder=9;weather.add(mesh);
 function update(t,dt){
  let dx=.106+.029*Math.sin(t*.84),dz=.039+.023*Math.cos(t*.61);
  for(let i=0;i<n;i++){
   let d=data[i];
   d.y-=dt*d.v;
   d.x+=dt*d.v*dx*d.s;d.z+=dt*d.v*dz;
   d.bottom=surfaceAt(d.x,d.z);
   if(d.y<=d.bottom||d.x>7.993||d.z>7.993){
    d.x=R(-7.985,7.774);d.z=R(-7.983,7.873);
    d.bottom=surfaceAt(d.x,d.z);d.y=d.ceil-R(0,.58);
   }
   let k=i*6,fade=Math.min(1,Math.max(.014,(d.ceil-d.y)*.75)),l=d.len*fade;
   arr[k]=d.x-dx*l*d.s;arr[k+1]=d.y+l;arr[k+2]=d.z-dz*l;
   arr[k+3]=d.x;arr[k+4]=d.y;arr[k+5]=d.z;
  }
  pos.needsUpdate=true;
 }
 update(0,0);return update;
}
const rainFns=[
 fallBatch(1480,.089,.247,.225,0x92b7da,8.798),
 fallBatch(622,.187,.413,.324,0x9ec8e5,10.103),
 fallBatch(213,.261,.546,.409,0xb7dcf3,11.229)
];
const dropCount=78,dropArray=new Float32Array(dropCount*6),dropGeo=new T.BufferGeometry();
const dropAttr=new T.BufferAttribute(dropArray,3);dropAttr.setUsage(T.DynamicDrawUsage);
dropGeo.setAttribute('position',dropAttr);
const dropLine=new T.LineSegments(dropGeo,new T.LineBasicMaterial({color:0xb4e8f7,transparent:true,opacity:.53,depthWrite:false,blending:T.AdditiveBlending}));
dropLine.frustumCulled=false;dropLine.renderOrder=8;weather.add(dropLine);
const drips=[];
for(let i=0;i<dropCount;i++){
 let x,z,top,base=.196;
 if(i<43){x=R(-6.279,3.635);z=R(2.417,2.494);top=3.353}
 else if(i<64){x=R(3.748,3.792);z=R(-5.652,2.281);top=3.356}
 else if(i<70){x=R(-6.28,3.65);z=2.461;top=4.742}
 else if(i<74){x=R(-7.912,-6.367);z=2.803;top=6.588}
 else{x=R(-5.948,-4.781);z=2.912;top=2.715}
 if(z>2.412&&z<2.886&&x>-6.078&&x<-4.704)base=2.678;
 else if(z>2.411&&z<2.833&&x>-4.563&&x<-3.394)base=1.286;
 drips.push({x,z,base,top,period:R(.81,2.232),offset:rand(),length:R(.067,.234)});
 if(base<.3)splashCenters.push([x+.049,z+.018,base]);
}
function droplets(t){
 for(let i=0;i<dropCount;i++){
  let d=drips[i],a=((t/d.period+d.offset)%1)*1.53,u=Math.min(1,a);
  let y=d.top-(d.top-d.base)*u*u;
  let k=i*6,l=a>=1?0:d.length*(.212+.842*u);
  dropArray[k]=d.x+.055*u*u;dropArray[k+1]=y;dropArray[k+2]=d.z+.027*u*u;
  dropArray[k+3]=dropArray[k]-.018*l;dropArray[k+4]=Math.min(d.top,y+l);dropArray[k+5]=dropArray[k+2]-.006*l;
 }
 dropAttr.needsUpdate=true;
}
const rippleN=266;
let rippleG=new T.PlaneGeometry(1,1);
rippleG.rotateX(-PI/2);
const rippleM=new T.ShaderMaterial({
 uniforms:{time:clock},transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,
 vertexShader:`
  attribute vec4 ripple;
  uniform float time;
  varying vec2 st;
  varying float age;
  varying float shine;
  void main(){
   st=uv*2.-1.;
   age=fract(time*ripple.x+ripple.y);
   shine=ripple.w;
   vec3 p=position*(.1+1.9*age)*ripple.z;
   gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(p,1.);
  }`,
 fragmentShader:`
  varying vec2 st;
  varying float age;
  varying float shine;
  void main(){
   float r=length(st);
   float theta=atan(st.y,st.x);
   float a=abs(r-.81+.014*sin(theta*6.+age*7.));
   float aa=max(fwidth(r)*.83,.016);
   float line=(1.-smoothstep(.012,.018+aa,a))*(.69+.31*sin(theta*3.5+shine*21.));
   line+=(1.-smoothstep(.013,.022+aa,abs(r-.52)))*smoothstep(.18,.47,age)*.41;
   line+=max(0.,1.-r*4.)*(1.-smoothstep(.02,.31,age));
   float opacity=line*(1.-age)*(1.-age*.51)*shine;
   gl_FragColor=vec4(.52,.779,.95,opacity);
   #include <colorspace_fragment>
  }`
});
let rippleMesh=new T.InstancedMesh(rippleG,rippleM,rippleN),ripAttr=new Float32Array(rippleN*4);
for(let i=0;i<rippleN;i++){
 let x,z,y,br,w;
 if(i<132){
  if(i%2){x=R(-7.748,7.739);z=R(4.542,7.757)}
  else{x=R(5.251,7.746);z=R(-7.737,7.731)}
  y=.037;br=R(.31,.741);w=R(.096,.301);
 }else if(i<181){
  x=R(-5.886,3.199);z=R(-5.28,1.91);y=4.596;br=R(.162,.393);w=R(.069,.181);
 }else if(i<220){
  if(i%2){x=R(-7.722,4.393);z=R(2.473,3.984)}
  else{x=R(3.813,4.663);z=R(-7.669,2.333)}
  y=.208;br=R(.235,.492);w=R(.076,.191);
 }else{
  let a=pick(splashCenters);x=a[0];z=a[1];y=a[2]+.016;br=R(.274,.603);w=R(.082,.18);
 }
 rippleMesh.setMatrixAt(i,new T.Matrix4().makeTranslation(x,y,z));
 ripAttr.set([R(.563,1.379),rand(),w,br],i*4);
}
rippleG.setAttribute('ripple',new T.InstancedBufferAttribute(ripAttr,4));
rippleMesh.frustumCulled=false;rippleMesh.renderOrder=6;weather.add(rippleMesh);
const sprayN=96,sprayG=new T.BufferGeometry(),sprayFloats=new Float32Array(sprayN*3*6);
const sprayAttr=new T.BufferAttribute(sprayFloats,3);sprayG.setAttribute('position',sprayAttr);sprayAttr.setUsage(T.DynamicDrawUsage);
const sprayMesh=new T.LineSegments(sprayG,new T.LineBasicMaterial({color:0xb9e3f2,transparent:true,opacity:.46,depthWrite:false,blending:T.AdditiveBlending}));
sprayMesh.frustumCulled=false;sprayMesh.renderOrder=8;weather.add(sprayMesh);
let sprayData=[];
for(let i=0;i<sprayN;i++){
 let x,z,y;
 if(i<26){
  let a=pick(splashCenters);x=a[0];z=a[1];y=a[2];
 }else if(i<67){
  x=R(-7.81,7.831);z=R(4.503,7.892);y=.02;
 }else if(i<82){
  x=R(5.117,7.836);z=R(-7.688,3.829);y=.02;
 }else{
  x=R(-5.992,3.422);z=R(-5.39,2.066);y=4.596;
 }
 sprayData.push({x,z,y,phase:rand(),rate:R(.845,1.997),r:R(.05,.125),h:R(.043,.117),a:R(0,TAU)});
}
function spray(t){
 for(let i=0;i<sprayN;i++){
  let s=sprayData[i],f=Math.min(1,((s.phase+t*s.rate)%1)*3.313);
  for(let j=0;j<3;j++){
   let a=s.a+j*TAU/3,dx=Math.cos(a)*s.r,dz=Math.sin(a)*s.r,k=(i*3+j)*6;
   let u=f,v=Math.min(1,f+.18);
   sprayFloats[k]=s.x+dx*u;sprayFloats[k+1]=s.y+4*s.h*u*(1-u);sprayFloats[k+2]=s.z+dz*u;
   sprayFloats[k+3]=s.x+dx*v;sprayFloats[k+4]=s.y+4*s.h*v*(1-v);sprayFloats[k+5]=s.z+dz*v;
  }
 }
 sprayAttr.needsUpdate=true;
}
const sideMat=basic(sideSignTex),towerMat=basic(towerTex);
function smooth(a,b,x){let u=Math.max(0,Math.min(1,(x-a)/(b-a)));return u*u*(3-2*u)}
function life(t,dt){
 clock.value=t;
 for(let f of rainFns)f(t,Math.min(.061,Math.max(0,dt)));
 droplets(t);spray(t);
 glassRain.offset.y=(t*.067)%1;
 let phase=(t+2.83)%19.73;
 let door=smooth(5.6,6.98,phase)*(1-smooth(9.3,11.22,phase));
 for(let d of doors)d.group.position.x=-1.035+d.side*(.535+.984*door);
 let p=t%13.73;
 let flicker=1-.014*(.5+.5*Math.cos(t*3.87))-.069*Math.exp(-Math.pow((p-7.72)*21,2))-.102*Math.exp(-Math.pow((p-7.945)*33,2));
 signMat.color.setRGB(flicker,flicker,flicker*.994);
 sideMat.color.setRGB(flicker*.993,flicker,flicker);
 let s=.989+.011*Math.sin(t*2.02);
 towerMat.color.setRGB(s,s,s);
 for(let g of towerGlows)g.material.opacity=.174+.012*Math.sin(t*2.02);
 for(let i=0;i<lampFlares.length;i++)lampFlares[i].material.opacity=.337+.011*Math.sin(t*1.8+i);
 for(let [mesh,op,off] of streaks){
  mesh.material.opacity=op*(.879+.091*Math.sin(t*2.416+off)+.048*Math.sin(t*5.83+off*1.37));
 }
 let ph=(t+15.71)%27.9;
 let sig=ph<11.58?0:ph<14.27?1:2;
 for(let a of signalLamps){
  let active=a.i===sig;
  if(active){
   a.mat.color.setHex(a.col);a.halo.material.opacity=.498+.031*Math.sin(t*2.411);
  }else{
   a.mat.color.setHex([0x21444b,0x514437,0x512f3d][a.i]);a.halo.material.opacity=.018;
  }
 }
 let tint=[0x3be6d2,0xffbd4c,0xff574b][sig];
 signalPool.material.color.setHex(tint);signalStreak.material.color.setHex(tint);
 signalPool.material.opacity=.173+.024*Math.sin(t*4.16);
}
life(0,0);
camera.fov=31.5;camera.near=.085;camera.far=180;
const yaw=.457,tilt=.384;
const viewDir=V(Math.sin(yaw)*Math.cos(tilt),Math.sin(tilt),Math.cos(yaw)*Math.cos(tilt));
const viewRight=V(Math.cos(yaw),0,-Math.sin(yaw));
const viewUp=V().crossVectors(viewDir,viewRight).normalize();
const framing=[];
for(let x of [-8.08,8.08])for(let z of [-8.08,8.08])for(let y of [-.782,.225])framing.push(V(x,y,z));
for(let x of [-6.404,3.791])for(let z of [-5.831,2.507])framing.push(V(x,4.853,z));
for(let p of [poleA,poleB])for(let d of [-.973,.973])framing.push(V(p[0],p[1]+.192,p[2]+d));
for(let x of [-7.986,-6.285])framing.push(V(x,6.757,2.791));
framing.push(V(4.594,6.982,2.812),V(7.407,4.649,1.45),V(-4.494,5.817,-3.644),V(-7.981,5.86,-2.694));
function layout(){
 let aspect=Math.max(.14,camera.aspect||1),v=Math.tan(camera.fov*PI/360)*.918,h=v*aspect;
 let best=Infinity,aim=V();
 for(let i=0;i<=55;i++){
  let y=.55+i*.052;
  let ctr=V(0,y,0).addScaledVector(viewRight,-.45);
  let mx=-Infinity,my=-Infinity,minus=-Infinity;
  for(let p of framing){
   let q=p.clone().sub(ctr),deep=q.dot(viewDir);
   mx=Math.max(mx,deep+Math.abs(q.dot(viewRight))/h);
   my=Math.max(my,deep+q.dot(viewUp)/v);
   minus=Math.max(minus,deep-q.dot(viewUp)/v);
  }
  const distance=Math.max(mx,my,minus);
  if(distance<best){ best=distance; aim.copy(ctr); }
 }
 controls.target.copy(aim);
 camera.position.copy(aim).addScaledVector(viewDir,best);
 camera.lookAt(aim);
 camera.updateProjectionMatrix();
 controls.minDistance=4;
 controls.maxDistance=best*2.4;
 controls.update();
 controls.saveState();
}
controls.enableDamping=true;
controls.dampingFactor=.075;
controls.maxPolarAngle=THREE.MathUtils.degToRad(88);
controls.autoRotate=false;
layout();
window.addEventListener('resize',()=>requestAnimationFrame(layout));
animate(life);
})();
