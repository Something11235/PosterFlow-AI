// 标题：星轨仪
// 星图为手绘的示意地图，时间从十点零八分开始。
const PI=Math.PI, turn=2*PI, degree=PI/180;
let state=1831;
const random=()=>((state=state*48271%2147483647)/2147483647);

function texture(w,h,paint){
  const bitmap=document.createElement('canvas');
  bitmap.width=w;bitmap.height=h;
  paint(bitmap.getContext('2d'),w,h);
  const map=new THREE.CanvasTexture(bitmap);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return map;
}
function circle(ctx,x,y,r,color){
  ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,turn);ctx.fill();
}
function flare(ctx,x,y,r,color){
  const g=ctx.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
  circle(ctx,x,y,r,g);
}

// 天幕与摄影棚反射分开，导出时只保留仪器本身。
scene.background=texture(1600,1200,(ctx,w,h)=>{
  const grad=ctx.createRadialGradient(800,530,0,800,530,872);
  grad.addColorStop(0,'#1b5271');grad.addColorStop(.6,'#0b213d');grad.addColorStop(1,'#040a19');
  ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
  for(let i=0;i<630;i++){
    const x=random()*w,y=random()*h,r=.28+random()**4*1.38;
    ctx.globalAlpha=.18+random()*.68;
    circle(ctx,x,y,r,i%5?'#c4e5ff':'#ffdc9b');
    if(i%32===0){
      flare(ctx,x,y,14,'#6fe8ff75');
      ctx.fillStyle='#ede3cc';ctx.fillRect(x-.62,y-5,1.24,10);
      ctx.fillRect(x-3.5,y-.56,7,1.12);
    }
  }
});
const reflection=texture(512,256,(ctx,w,h)=>{
  const g=ctx.createLinearGradient(0,0,0,h);
  ['#ffe2bf','#94b1dc','#101928','#3f5e7a','#492717','#110e21'].forEach((col,i)=>g.addColorStop(i/5,col));
  ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#fff1cc';ctx.fillRect(25,55,48,96);ctx.fillRect(352,8,82,65);
  ctx.fillStyle='#ebf9ff';ctx.fillRect(230,80,17,86);ctx.fillRect(126,45,56,34);
  ctx.fillStyle='#b6eaff';ctx.fillRect(394,132,70,35);
});
reflection.mapping=THREE.EquirectangularReflectionMapping;
scene.environment=reflection;
scene.environmentIntensity=1.28;
const side=new THREE.DirectionalLight(0x97e9ff,3.4);
side.position.set(-6,4,-4);
const rim=new THREE.DirectionalLight(0xffc18b,1.5);
rim.position.set(-4,-2,4);
scene.add(side,rim);

const instrument=new THREE.Group();
instrument.name='星轨仪';
scene.add(instrument);
function group(parent,name,x=0,y=0,z=0){
  const node=new THREE.Group();
  node.name=name;node.position.set(x,y,z);parent.add(node);return node;
}
function metal(color,metalness=.67,roughness=.29,options={}){
  return new THREE.MeshStandardMaterial({color,metalness,roughness,...options});
}
const brass=metal(0xe3a651,.78,.27),lightGold=metal(0xffdc89,.67,.21);
const shadowGold=metal(0x99562d,.64,.35),enamel=metal(0x112d42,.42,.22);
const midnight=metal(0x09152b,.32,.34),jade=metal(0x199e9d,.44,.2,{emissive:0x033d44});
const pearl=metal(0xffebcd,.24,.32),ruby=metal(0xbd4431,.38,.23);
const azure=metal(0x8ef9ff,.24,.25,{emissive:0x248191});
function mesh(parent,geometry,material,x=0,y=0,z=0){
  const node=new THREE.Mesh(geometry,material);
  node.position.set(x,y,z);parent.add(node);return node;
}
const sphere=new THREE.SphereGeometry(1,36,24);
const block=new THREE.BoxGeometry(1,1,1);
function ball(parent,color,size,x=0,y=0,z=0){
  const node=mesh(parent,sphere,color,x,y,z);node.scale.setScalar(size);return node;
}
function cube(parent,color,w,h,d,x=0,y=0,z=0){
  const node=mesh(parent,block,color,x,y,z);node.scale.set(w,h,d);return node;
}
function rod(parent,color,r,h,y=0,top=r){
  return mesh(parent,new THREE.CylinderGeometry(top,r,h,64),color,0,y,0);
}
function ring(parent,color,r,t,z=0){
  return mesh(parent,new THREE.TorusGeometry(r,t,12,144),color,0,0,z);
}
function rimAt(parent,color,r,t,y){
  const node=ring(parent,color,r,t);
  node.position.y=y;node.rotation.x=PI/2;return node;
}
function spindle(parent,color,points){
  return mesh(parent,new THREE.LatheGeometry(points.map(([r,y])=>new THREE.Vector2(r,y)),112),color);
}

// 逐层车削的黄铜底座、搪瓷饰带与扇形镶嵌。
const base=group(instrument,'星砂底座');
spindle(base,brass,[[0,-3.56],[1.4,-3.56],[1.55,-3.54],[1.68,-3.46],[1.68,-3.40],[1.57,-3.35],[1.55,-3.13],[1.64,-3.07],[1.64,-3],[1.5,-2.94],[0,-2.94]]);
rod(base,enamel,1.57,.21,-3.24);
rimAt(base,lightGold,1.56,.029,-3.34);
rimAt(base,lightGold,1.57,.029,-3.14);
rimAt(base,shadowGold,1.66,.014,-3.4);
rod(base,midnight,1.49,.044,-2.93);
for(const radius of [.66,.82,1.31,1.45])rimAt(base,brass,radius,.014,-2.904);
for(let i=0;i<48;i++){
  const a=turn*i/48;
  const tick=cube(base,i%4?brass:lightGold,i%4?.018:.041,.022,i%4?.095:.31,
    Math.sin(a)*1.15,-2.9,Math.cos(a)*1.15);
  tick.rotation.y=a;
  const jewel=cube(base,i%4?brass:jade,.082,.082,.035,1.576*Math.sin(a),-3.24,1.576*Math.cos(a));
  jewel.rotation.order='YXZ';jewel.rotation.y=a;jewel.rotation.z=PI/4;
}
spindle(base,lightGold,[[.27,-2.93],[.72,-2.92],[.74,-2.86],[.52,-2.81],[.42,-2.72],[.4,-2.55],[.54,-2.5],[.54,-2.46],[0,-2.46]]);
rod(base,enamel,.41,.123,-2.64);
rimAt(base,brass,.436,.022,-2.57);
ball(base,azure,.092,0,-2.63,.414);

// 星盘刻度、罗马数字与十二时位的小星标。
const plate=group(instrument,'十二时盘',0,0,-.09);
const dialMap=texture(1536,1536,(ctx,w)=>{
  ctx.translate(w/2,w/2);
  ctx.fillStyle='#0a253a';ctx.fillRect(-768,-768,w,w);
  for(let i=0;i<240;i++){
    const major=i%20===0;
    ctx.fillStyle=major?'#fff2ae':i%4?'#bc955e':'#ffe2aa';
    const s=major?7:i%4?2:3;
    ctx.fillRect(-s/2,-754,s,major?25:i%4?9:17);
    if(major){
      ctx.fillStyle='#ffe2a5';ctx.font='bold 42px Georgia,serif';ctx.textAlign='center';
      ctx.fillText(['XII','I','II','III','IV','V','VI','VII','VIII','IX','X','XI'][i/20],0,-681);
    }else if(i%20===10){
      ctx.fillStyle='#7fcfc6';ctx.beginPath();
      ctx.moveTo(0,-710);ctx.lineTo(6,-695);ctx.lineTo(0,-680);ctx.lineTo(-6,-695);ctx.fill();
    }
    ctx.rotate(turn/240);
  }
});
const faceGeometry=new THREE.RingGeometry(2.13,2.47,180);
const positions=faceGeometry.attributes.position,uv=faceGeometry.attributes.uv;
for(let i=0;i<positions.count;i++)uv.setXY(i,.5+positions.getX(i)/4.94,.5+positions.getY(i)/4.94);
const face=metal(0xffffff,.27,.38,{map:dialMap});
mesh(plate,faceGeometry,face,0,0,.082);
const backFace=mesh(plate,faceGeometry,face,0,0,-.082);
backFace.rotation.y=PI;
for(const r of [2.13,2.47]){
  const wall=mesh(plate,new THREE.CylinderGeometry(r,r,.16,160,1,true),shadowGold);
  wall.rotation.x=PI/2;
  if(r<2.2){wall.material=shadowGold.clone();wall.material.side=THREE.DoubleSide;}
  ring(plate,lightGold,r,.036,.077);ring(plate,brass,r,.036,-.077);
}
ring(plate,brass,2.48,.047);
for(let i=0;i<12;i++){
  const a=turn*i/12;
  const mount=group(plate,'时钉',2.51*Math.sin(a),2.51*Math.cos(a));
  mount.rotation.z=-a;
  cube(mount,brass,.116,.116,.17).rotation.z=PI/4;
  ball(mount,i%3?lightGold:jade,i%3?.039:.077,0,0,.093);
}
const crown=group(plate,'极星冠',0,2.51,0);
rod(crown,brass,.138,.162,.056,.11);
ball(crown,jade,.123,0,.198);
rod(crown,lightGold,.07,.208,.32,.001);

function hand(name,radius,y,color,width){
  const pivot=group(instrument,name,0,0,y);
  cube(pivot,color,width,radius,.035,0,radius/2);
  const tip=mesh(pivot,new THREE.OctahedronGeometry(1),lightGold,0,radius);
  tip.scale.set(.104,.254,.054);
  ball(pivot,ruby,.045,0,radius,.051);
  return pivot;
}
const hours=hand('时针',1.92,-.32,lightGold,.094);
const minutes=hand('分针',2.03,-.43,brass,.068);
const sweep=group(instrument,'秒刻',0,0,.055);
const secondPoint=mesh(sweep,new THREE.OctahedronGeometry(1),ruby,0,2.12);
secondPoint.scale.set(.07,.16,.055);

// 立体的天轴与黄道，球心前方留出完整的地理视野。
const tilt=group(instrument,'地轴');
tilt.rotation.z=-23.4*degree;
rod(tilt,brass,.036,4.35);
for(const sign of [-1,1]){
  ball(tilt,brass,.115,0,sign*2.138);
  rod(tilt,lightGold,.138,.13,sign*1.274);
  rod(tilt,shadowGold,.103,.096,sign*1.389);
  ball(tilt,azure,.079,0,sign*1.493);
}
const meridian=group(tilt,'子午环');
meridian.rotation.y=-.38;
ring(meridian,brass,1.489,.041);
ring(meridian,lightGold,1.544,.011);
for(let i=0;i<36;i++){
  const a=turn*i/36;
  cube(meridian,lightGold,.021,i%3?.07:.132,.03,Math.sin(a)*1.52,Math.cos(a)*1.52).rotation.z=-a;
}

// 绘制经纬线、海岸、陆地纹理与港口，地图会随模型一起写入 GLB。
const atlas=texture(1536,768,(ctx,w,h)=>{
  const sea=ctx.createLinearGradient(0,0,0,h);
  sea.addColorStop(0,'#267896');sea.addColorStop(.32,'#0b5079');
  sea.addColorStop(.62,'#08315c');sea.addColorStop(1,'#176a80');
  ctx.fillStyle=sea;ctx.fillRect(0,0,w,h);
  const x=lon=>(lon+180)*w/360,y=lat=>(90-lat)*h/180;
  for(let i=0;i<48;i++)flare(ctx,random()*w,random()*h,37+130*random(),i%2?'#23aeb839':'#01123469');
  const continents=[
    [-18,27,-10,34,7,38,12,33,24,32,33,30,37,18,44,11,52,12,49,4,42,-3,40,-12,34,-19,36,-24,29,-33,19,-35,13,-28,12,-18,8,-12,11,-4,8,4,0,5,-8,4,-16,10,-18,18],
    [-9,36,-9,43,-2,44,3,48,-4,49,6,52,9,56,21,56,30,60,21,66,12,58,5,58,7,64,15,69,32,71,39,66,35,63,45,67,61,69,68,73,72,66,84,73,98,77,110,76,114,71,128,71,136,73,146,71,153,72,175,67,179,62,163,59,158,50,156,56,161,61,149,59,139,52,135,46,131,43,129,39,125,35,124,40,121,39,122,31,118,24,110,21,106,20,109,12,104,9,100,15,102,3,98,8,97,16,91,22,86,21,78,8,73,17,70,21,65,26,57,26,51,30,56,23,60,23,50,15,44,13,35,29,34,36,26,36,30,40,25,40,24,35,18,43,14,45,17,39,14,38,9,44,4,43,-2,36],
    [-168,67,-151,71,-135,69,-120,70,-104,72,-93,68,-85,70,-90,63,-79,53,-74,58,-79,63,-66,60,-55,48,-67,45,-74,40,-80,33,-81,25,-88,30,-96,28,-97,20,-91,19,-87,22,-84,12,-78,8,-83,8,-94,16,-104,20,-112,29,-114,25,-119,34,-124,45,-126,51,-135,57,-141,58,-150,61,-160,56,-153,62,-166,62],
    [-82,8,-75,11,-68,11,-58,7,-50,1,-44,-2,-35,-6,-39,-16,-43,-23,-51,-27,-57,-34,-64,-41,-65,-49,-72,-55,-75,-47,-72,-32,-75,-20,-81,-8,-78,0],
    [113,-22,122,-17,129,-14,133,-11,137,-17,142,-10,145,-17,153,-26,151,-35,144,-39,135,-34,130,-31,119,-34,114,-29],
    [-73,77,-56,82,-28,82,-14,77,-25,68,-44,60,-54,67,-59,76],
    [48,-13,51,-15,47,-25,44,-22,45,-17],
    [129,32,137,37,142,44,141,36,136,34],
    [95,6,104,0,107,-7,103,-6],[108,1,115,6,119,3,116,-4,111,-3],
    [130,-2,142,-2,151,-8,139,-6],[166,-45,177,-36,174,-43,170,-46],
    [-8,51,-4,59,1,52],[-12,51,-9,55,-6,53],[-25,64,-20,67,-14,64],
    [-180,-74,-135,-74,-115,-71,-82,-75,-59,-64,-61,-75,-21,-69,32,-67,93,-69,132,-65,175,-74,180,-73,180,-90,-180,-90]
  ];
  for(const land of continents){
    ctx.beginPath();ctx.moveTo(x(land[0]),y(land[1]));
    for(let i=2;i<land.length;i+=2){
      const n=Math.ceil(Math.hypot(land[i]-land[i-2],land[i+1]-land[i-1]));
      for(let j=1;j<=n;j++){
        const a=land[i-2]+(land[i]-land[i-2])*j/n,b=land[i-1]+(land[i+1]-land[i-1])*j/n;
        ctx.lineTo(x(a)+random()*5-2.5,y(b)+random()*5-2.5);
      }
    }
    ctx.closePath();ctx.lineJoin='round';
    ctx.strokeStyle='#49d3c9';ctx.lineWidth=9;ctx.stroke();
    ctx.strokeStyle='#ffdd84';ctx.lineWidth=4.5;ctx.stroke();
    ctx.fillStyle='#c39950';ctx.fill();ctx.save();ctx.clip();
    for(let j=0;j<80;j++)flare(ctx,random()*w,random()*h,36+112*random(),j%3?'#ffe6a1c8':'#995825a0');
    for(let j=0;j<4000;j++)circle(ctx,random()*w,random()*h,random()*1.8,j%2?'#ffe7a480':'#75371e6e');
    ctx.restore();
  }
  for(let i=0;i<24;i++){
    ctx.fillStyle='#ffe2b04a';ctx.fillRect(w*i/24,0,1.4,h);
    if(i<12)ctx.fillRect(0,h*i/12,w,i===6?2.7:1.4);
  }
  for(const [lon,lat] of [[121,31],[114,22],[139,36],[104,1],[80,13],[55,25],[31,31],[29,41],[2,48],[12,42],[105,22],[151,-34],[-74,41],[-122,38],[-43,-23]]){
    flare(ctx,x(lon),y(lat),13,'#fff5ac');
    circle(ctx,x(lon),y(lat),2.2,'#fffbe3');
  }
});
const world=mesh(tilt,new THREE.SphereGeometry(1.24,96,64),metal(0xffffff,.21,.38,{map:atlas}));
world.name='地球';
const banded=texture(256,256,(ctx,w,h)=>{
  const colors=['#bb592e','#f79552','#f2c28f','#ffe4b4','#d46f42','#c48456'];
  for(let row=0;row<h;){
    const dy=2+random()*23;ctx.fillStyle=colors[Math.floor(random()*colors.length)];
    ctx.fillRect(0,row,w,dy+1);row+=dy;
  }
});
function orbit(name,r,a,b){
  const plane=group(instrument,name);
  plane.rotation.order='ZXY';
  plane.rotation.z=a;plane.rotation.x=b;
  ring(plane,lightGold,r,.024);
  const pivot=group(plane,name+' · 公转');
  return {pivot,body:group(pivot,name+' · 星体',r)};
}
const moon=orbit('月轮',1.876,-.64,1.16);
ball(moon.body,pearl,.205);
ring(moon.body,brass,.226,.016);
ball(moon.body,jade,.069,0,.231);
const saturn=orbit('土星',2.91,.31,1.29);
const tiltPlanet=new THREE.Quaternion().setFromEuler(new THREE.Euler(.42,.12,-.33));
ball(saturn.body,metal(0xffffff,.1,.42,{map:banded}),.296);
for(const [r,t,color] of [[.371,.035,brass],[.442,.022,lightGold],[.494,.01,pearl]]){
  rimAt(saturn.body,color,r,t,0);
}
const sun=group(saturn.pivot,'日轮',-2.91);
ball(sun,metal(0xffba40,.35,.26,{emissive:0xad3a07}),.226);
for(let i=0;i<12;i++){
  const a=i*turn/12;
  const ray=mesh(sun,new THREE.OctahedronGeometry(1),lightGold,.294*Math.sin(a),.294*Math.cos(a));
  ray.scale.set(.04,i%3?.075:.118,.034);ray.rotation.z=-a;
}
for(let i=0;i<8;i++){
  const a=turn*(i+.5)/8;
  ball(saturn.pivot,i%2?jade:lightGold,.045,2.91*Math.sin(a),2.91*Math.cos(a));
}

// 横竖窗口均完整展示表盘和基座。缩放和环绕由内置控制器处理。
camera.fov=35;
camera.updateProjectionMatrix();
controls.target.set(0,-.47,0);
camera.position.copy(controls.target).addScaledVector(new THREE.Vector3(.245,.216,1).normalize(),12.9);
controls.minDistance=4.2;
controls.maxDistance=30;
animate(t=>{
  const zoom=Math.min(1,camera.aspect*1.08);
  if(camera.zoom!==zoom){camera.zoom=zoom;camera.updateProjectionMatrix()}
  const time=t+10*3600+8*60+23;
  hours.rotation.z=-turn*time/43200;
  minutes.rotation.z=-turn*time/3600;
  sweep.rotation.z=-turn*time/60;
  world.rotation.y=-2.03+t*.102;
  moon.pivot.rotation.z=2.14+t*.31;
  saturn.pivot.rotation.z=-.28+t*.143;
  saturn.pivot.getWorldQuaternion(sun.quaternion).invert();
  saturn.body.quaternion.copy(sun.quaternion).multiply(tiltPlanet);
  saturn.body.rotateY(t*.4);
  sun.rotateZ(t*.21);
});
// END_SCENE
