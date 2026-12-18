// 标题：月牙小卖部
// 用长焦镜头还原封面的等距构图，保留环绕、缩放和复位。
const T = THREE;
scene.clear();
const focus = new THREE.Vector3(0,1.75,0);
const direction = new THREE.Vector3(10,9.5,19).normalize();
const frameHeight = 10.8;
camera.fov = 4;
camera.near = 5;
const distance = frameHeight / (2 * Math.tan(camera.fov * Math.PI / 360));
camera.position.copy(focus).addScaledVector(direction,distance);
camera.lookAt(focus);
controls.target.copy(focus);
controls.minDistance = distance * .19;
controls.maxDistance = distance * 2.3;
controls.maxPolarAngle = Math.PI * .49;
function fit(){
  camera.zoom = Math.min(1,camera.aspect*.75);
  camera.updateProjectionMatrix();
}
fit();
controls.update();
  let seed=936372;
  const rand=() => ((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const {PI,cos,sin}=Math;
  const model=new T.Group(); model.name="月牙小卖部"; scene.add(model);
  const tex=(w,h,paint)=>{
    const c=document.createElement('canvas'); c.width=w;c.height=h;
    paint(c.getContext('2d'),w,h); const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t;
  };
  scene.background=tex(960,720,(ctx,w,h)=>{
    let g=ctx.createLinearGradient(w*.23,h*.95,w*.53,0);
    g.addColorStop(0,'#1f174b');g.addColorStop(.6,'#57417c');g.addColorStop(1,'#27244f');
    ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
    g=ctx.createRadialGradient(490,225,0,480,240,460);
    g.addColorStop(0,'#d8698f99');g.addColorStop(1,'#bd427200');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
    for(let i=0;i<62;i++){
      const x=rand()*w,y=rand()*h*.76;
      ctx.fillStyle='rgba(255,226,172,'+(.1+rand()*.55)+')';ctx.beginPath();ctx.arc(x,y,.2+rand()*1.2,0,PI*2);ctx.fill();
    }
  });
  const hemi=new T.HemisphereLight('#f8d7ff','#e59eff',.83);scene.add(hemi);
  const light=(color,intensity,x,y,z,shadow)=>{
    const l=new T.DirectionalLight(color,intensity);l.position.set(x,y,z);l.castShadow=!!shadow;
    if(shadow){Object.assign(l.shadow.camera,{near:1,far:45,left:-8,right:8,top:8,bottom:-8});l.shadow.mapSize.set(1536,1536);l.shadow.bias=-.0004;l.shadow.normalBias=.019;l.shadow.radius=3;}
    scene.add(l);
  };
  light('#ffe4c6',1.34,-6,12,8,true);light('#a7daff',1.95,4,6,-6);
  const point=(color,power,p,dist=0)=>{
    const l=new T.PointLight(color,power,dist,1.7); l.position.set(...p);scene.add(l);
  }
  const mat=(color,opt={})=>new T.MeshStandardMaterial({color,roughness:.64,...opt});
  const lit=(color,intensity=.75)=>mat(color,{emissive:color,emissiveIntensity:intensity});
  const basic=color=>new T.MeshBasicMaterial({color});
  function put(g,m,x,y,z,group=model){
    const o=new T.Mesh(g,m.isMaterial?m:mat(m));
    o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;group.add(o);return o;
  }
  const unitBox=new T.BoxGeometry(), unitSphere=new T.SphereGeometry(1,20,14);
  const box=(m,x,y,z,w,h,d,group)=>{
    const o=put(unitBox,m,x,y,z,group);
    o.scale.set(w,h,d);return o;
  };
  const ball=(m,x,y,z,w,h=w,d=w,group)=>{
    const o=put(unitSphere,m,x,y,z,group);o.scale.set(w/2,h/2,d/2);return o;};
  const cyl=(m,x,y,z,r,h,rt=r,group)=>put(new T.CylinderGeometry(rt,r,h,30),m,x,y,z,group);
  const rod=(m,a,b,r,group)=>{
    const p=new T.Vector3(...a), v=new T.Vector3(...b).sub(p);
    const o=cyl(m,...p.addScaledVector(v,.5).toArray(),r,v.length(),r,group);
    o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o;
  };
  function profile(w,h,r){
    const u=w/2, v=h/2;
    const sh = new T.Shape();
    sh.moveTo(-u+r,-v); sh.lineTo(u-r,-v);
    sh.absarc(u-r,-v+r,r,-PI/2,0); sh.lineTo(u,v-r);
    sh.absarc(u-r,v-r,r,0,PI/2); sh.lineTo(-u+r,v);
    sh.absarc(-u+r,v-r,r,PI/2,PI); sh.lineTo(-u,-v+r);
    sh.absarc(-u+r,-v+r,r,PI,PI*1.5); sh.closePath(); return sh;
  }
  const extrude=(shape,m,x,y,z,d,bevel=.016,group)=>put(new T.ExtrudeGeometry(shape,{depth:d-2*bevel,bevelEnabled:true,bevelThickness:bevel,bevelSize:bevel,bevelSegments:3,curveSegments:10}).translate(0,0,-(d-2*bevel)/2),m,x,y,z,group);
  const rbox=(m,x,y,z,w,h,d,r,group)=>extrude(profile(w,h,r),m,x,y,z,d,Math.min(.016,d*.19),group);
  const slab=(m,x,y,z,w,h,d,r,group)=>{const o=rbox(m,x,y,z,w,d,h,r,group);o.rotation.x=-PI/2;return o;};
  const texGlow=tex(256,256,ctx=>{
    const g=ctx.createRadialGradient(128,128,1,128,128,128);g.addColorStop(0,'#ffffffe0');g.addColorStop(.13,'#ffffffa0');g.addColorStop(.39,'#ffffff54');g.addColorStop(.72,'#ffffff14');g.addColorStop(1,'#ffffff00');ctx.fillStyle=g;ctx.fillRect(0,0,256,256);
  });
  const glow=(color,strength,x,y,z,w,h=w)=>{
    const o=new T.Sprite(new T.SpriteMaterial({color,map:texGlow,transparent:true,opacity:strength,depthWrite:false,blending:T.AdditiveBlending}));
    o.position.set(x,y,z);o.scale.set(w,h,1);model.add(o);return o;
  };
  const shade=(group,x,y,z,w,d,opacity=.8,color='#120724')=>{
    const o=put(new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({map:texGlow,color,transparent:true,opacity,depthWrite:false}),x,y,z,group);
    o.castShadow=false;o.receiveShadow=false;o.rotation.x=-PI/2;return o;
  };
  const jade='#009689',mint=lit('#3ad6bb',.37), shadow='#23405b', ivory=lit('#fff0bc',.59),stucco='#ffdb9f';
  const neon=basic('#fffcc2'), aqua=basic('#80ffdf'), terracotta='#d76246';
  const glass=mat('#96f8ff',{roughness:.17,transparent:true,opacity:.08,depthWrite:false});
  // Shop footprint x[-3.45,3.05], z[-3.05,1.15]
  const cx=-.20, cz=-.95;
  box('#9b543f',cx,.14,cz,6.5,.28,4.20);
  box('#7e4c3c',cx,2.83,cz,6.5,.16,4.2);
  box(lit('#ef8944',.54),cx,1.54,-3,6.49,2.58,.10);
  box(lit('#ffb05b',.87),-3.4,1.54,cz,.10,2.58,4.1);
  box(lit('#f6bd70',.6),cx,.29,cz,6.45,.06,4.14);
  const wire='#294051';
  // Warm interiors
  point('#ff9136',5,[.6,1.52,-.45],5);
  point('#ffbd5f',3.3,[-1.75,1.75,.92],4);
  point('#ff993e',4.2,[2.8,1.85,-1.35],4);
  const products=['#f27859','#f9d99d','#c46e54','#ffc747','#73bb95','#b2595a','#edaf67','#ffb396'].map(c=>lit(c,.41));
  function rack(x,z,w,levels,yaw=0){
    const g = new T.Group();model.add(g);g.position.set(x,0,z);g.rotation.y=yaw;
    box(lit('#eb9652',.55),0,.35+levels*.206,-.19,w,levels*.41,.08,g);
    box('#c95e3d',0,.33,.04,w+.06,.08,.54,g);
    for(let l=0;l<=levels;l++){
      const y=.40+.41*l;
      box(lit('#9a4d3b',.48),0,y,0,w+.02,.064,.52,g); box(lit('#fff0a8',.83),0,y+.02,.266,w+.01,.032,.025,g);
      if(l===levels)break;
      for(let u=-w/2+.06;u<w/2-.12;){
        const w0=.085+rand()*.18, h=.17+rand()*.166;
        if(u+w0>w/2)break;
        const c=products[Math.floor(rand()*products.length)];
        box(c,u+w0/2,y+.03+h/2,.055,w0,h,.21,g);
        if(rand()<.8)box(lit('#fae4ac',.65),u+w0/2,y+.03+h*.55,.164,w0*.92,.056,.024,g);
        u+=w0+.028;
      }
    }
    for(const side of [-1,1])box('#bd6646',side*w/2,.42+levels*.204,0,.05,levels*.41+.04,.49,g)
  }
  rack(-.3,-2.56,5.96,5);
  rack(-2.99,-.72,3.1,4,PI/2);
  rack(-.5,.44,3.0,3);
  rack(2.46,-1.46,2.01,3,PI/2);
  // Pendant enamel lamps
  for(const [x,z] of [[-1.32,.29],[.57,.3],[2.07,-.05],[1.85,-1.87]]){
    cyl('#775050',x,2.63,z,.018,.34);
    cyl(lit('#ef7350',.16),x,2.38,z,.25,.19,.09);
    ball(neon,x,2.29,z,.39,.11,.39);glow('#ffaf32',.86,x,2.26,z+.08,1.29);
  }
  box(neon,cx,2.57,-2.9,6.4,.09,.12);
  // Window frames, bronze gasket and cream corner posts
  box(glass,cx,1.55,1.14,6.4,2.5,.015).castShadow=false;
  box(glass,3.04,1.55,cz,.015,2.5,4.08).castShadow=false;
  for(const x of [-3.37,-2.09,-.53,.94,2.52,2.97]){
    const post=x===-3.37||x===2.97;
    box(post?stucco:wire,x,1.52,1.145,post?.168:.066,2.7,.104);
    if(!post)box('#ffd091',x-.025,1.5,1.20,.014,2.54,.017);
  }
  for(const z of [-2.96,-1.53,-.21])box(z===-2.96?stucco:wire,3.05,1.5,z,.105,2.65,z===-2.96?.18:.075);
  for(const [y,h] of [[.315,.105],[2.37,.063],[2.744,.11]]){
    box(wire,cx,y,1.13,6.5,h,.114);box(wire,3.04,y,cz,.117,h,4.13);
  }
  for(const y of [.095,.23]){
    box(jade,cx,y,1.16,6.54,.113,.13);box(jade,3.09,y,cz,.1,.113,4.24);
  }
  // Entrance overhang and step
  for(const x of [.98,2.53])box('#009d83',x,1.25,1.218,.106,2.4,.134);
  box('#009d83',1.75,2.34,1.218,1.62,.11,.135);
  box('#ffdda0',1.735,1.33,1.23,.041,2.01,.047);
  for(const x of [1.63,1.83])rod('#9c453d',[x,1.08,1.315],[x,1.42,1.315],.031);
  slab('#db9681',1.73,.083,1.492,1.94,.156,.76,.12);
  slab('#7b4253',1.73,.164,1.50,1.59,.035,.48,.08);
  box(neon,1.74,.118,1.866,1.64,.028,.018);
  // Green wrapping canopy in layered enamel
  for(const [y,h,w,d,r,c] of [[2.86,.155,7.26,5.02,.47,shadow],[2.977,.079,7.29,5.04,.48,aqua],[3.043,.069,7.28,5.04,.48,jade],[3.228,.319,7.255,5.01,.475,ivory],[3.513,.268,7.29,5.04,.48,mint],[3.67,.063,7.26,5.02,.47,aqua],[3.736,.099,7.235,4.996,.47,jade],[3.79,.064,6.91,4.65,.36,'#39637a']])slab(c,cx,y,cz,w,h,d,r);
  for(const x of [-2.92,-1.56,-.2,1.16,2.52]){
    cyl(neon,x,2.766,1.35,.092,.036);
    glow('#ffb22d',.57,x,2.71,1.39,.68,.55);
  }
  for(const z of [-2.33,-1.14,.05])cyl(neon,3.23,2.766,z,.09,.036);
  // Rooftop planters and ventilation
  slab('#2b464e',cx,3.83,cz,6.57,.05,4.28,.31);
  for(const x of [-3.34,2.94])box('#308a83',x,3.88,cz,.13,.07,3.83);
  for(const x of [1.02,1.96]){
    box('#31445f',x,3.93,-1.76,.82,.21,.9);
    rbox('#a6b2bd',x,4.17,-1.76,.74,.44,.84,.07);
    cyl('#485576',x,4.41,-1.76,.3,.045);
    for(let j=0;j<8;j++)box('#c2ced3',x,4.44,-1.76,.016,.016,.60).rotation.y=j*PI/8;
    cyl('#96acb7',x,4.458,-1.76,.1,.029);
    for(let j=0;j<4;j++)box('#5d6482',x,4.025+j*.08,-1.332,.54,.024,.016);
  }
  // The sign is a single extruded moon and two flares
  const moon=new T.Shape();
  moon.moveTo(.42,1.02);
  moon.bezierCurveTo(-1.37,1.2,-1.49,-1.02,.06,-1.095);
  moon.bezierCurveTo(.57,-1.116,.965,-.85,1.09,-.38);
  moon.bezierCurveTo(-.04,-.99,-.62,.65,.42,1.02);
  moon.closePath();
  const sign=new T.Group();model.add(sign);sign.position.set(-.61,5.287,.69);sign.rotation.y=.3;sign.scale.setScalar(1.17);
  rbox('#2b535f',-.02,-1.16,0,1.1,.16,.53,.05,sign);
  for(const x of [-.29,.19])cyl('#ec8444',x,-1.02,0,.053,.35,.053,sign);
  extrude(moon,lit('#ff840a',.5),0,0,0,.32,.071,sign);
  extrude(moon,basic('#ffde47'),0,0,.172,.062,.015,sign);
  extrude(moon,basic('#fff394'),0,0,.21,.027,.008,sign).scale.setScalar(.94);
  point('#ff9e12',3.5,[-.8,4.55,1.1],3.9);glow('#ffc512',.46,-.62,5.48,1.18,4.85);
  const stars=[];
  function star(x,y,z,s){
    const sh=new T.Shape();sh.moveTo(0,s);
    sh.quadraticCurveTo(.07*s,.064*s,.79*s,0);sh.quadraticCurveTo(.07*s,-.07*s,0,-s);
    sh.quadraticCurveTo(-.07*s,-.07*s,-.79*s,0);sh.quadraticCurveTo(-.07*s,.07*s,0,s);
    const obj=extrude(sh,neon,x,y,z,.067,.014);stars.push(obj);obj.rotation.y=.4;glow('#ffb036',.77,x,y,z+.1,s*4);
  }
  star(.137,5.5,.495,.39);star(.767,5.965,.33,.176);


  // A tiny vending machine with three stocked trays
  {
    const g=new T.Group();g.position.set(-2.82,0,1.775);model.add(g);
    for(const x of [-.6,.6])box('#243054',x,.081,0,.18,.16,.82,g);
    rbox('#f34849',0,1.26,0,1.48,2.385,.89,.102,g);
    rbox(lit('#ec3646',.32),0,1.268,.446,1.43,2.245,.076,.074,g);
    rbox('#76223d',0,1.718,.49,1.255,1.245,.084,.05,g);
    rbox(basic('#fffbcc'),0,1.718,.551,1.195,1.158,.052,.038,g);
    const cans=['#ea6041','#4bcaba','#ffb84d','#79d7dc','#f68987','#82d798','#efb451'];
    for(let j=0;j<3;j++){
      const y=1.19+j*.373;
      box('#cc5356',0,y,.598,1.18,.083,.105,g);
      for(let k=0;k<6;k++){
        const x=(k-2.5)*.18;
        cyl(lit(cans[(k+j*2)%7],.43),x,y+.164,.596,.068,.226,.069,g);
        cyl('#ffede1',x,y+.16,.597,.07,.054,.07,g);
        cyl('#be836e',x,y+.28,.597,.049,.019,.05,g);
        box(aqua,x,y,.664,.067,.026,.015,g);
      }
    }
    rbox('#fda276',-.212,.819,.496,.858,.345,.047,.044,g);
    rbox('#312d4e',.429,.835,.496,.344,.355,.068,.035,g);
    box(aqua,.434,.899,.539,.217,.057,.012,g);
    cyl('#fe904f',.48,.766,.549,.062,.024,.062,g).rotation.x=PI/2;
    rbox('#762438',0,.428,.485,1.08,.316,.066,.043,g);
    rbox('#291939',0,.461,.52,.975,.185,.046,.042,g);
    glow('#ffab52',.39,-2.7,1.75,2.45,2.05);
    point('#ff474c',2.1,[-2.51,.48,2.61],2.6)
  }
  // A sleepy orange cat
  const lids=[];
  {
    const g=new T.Group();model.add(g);g.name="橘猫";g.position.set(.37,.018,2.186);g.rotation.y=.467;g.scale.setScalar(1.22);
    const orange=lit('#fc8a22',.17), cream=lit('#fff1c1',.31), stripe='#c7501e', eyes='#401929';
    ball(orange,0,.304,-.123,.647,.65,.722,g);
    ball(cream,0,.326,.054,.455,.497,.457,g);
    for(const s of [-1,1]){
      ball(orange,s*.135,.184,.114,.192,.368,.235,g);
      ball(cream,s*.156,.096,.224,.206,.139,.231,g);
      const ear=put(new T.ConeGeometry(.171,.324,4),orange,s*.249,.952,0,g);
      ear.rotation.z=-s*.346;ear.rotation.y=PI*.25;
      const inside=put(new T.ConeGeometry(.09,.216,4),lit('#ff846f',.24),s*.257,.96,.068,g);
      inside.rotation.copy(ear.rotation);
    }
    ball(orange,0,.712,0,.779,.633,.616,g);
    for(const s of [-1,1]){
      ball(cream,s*.079,.607,.233,.223,.172,.143,g);
      const pupil=ball(eyes,s*.162,.732,.281,.065,.095,.045,g);
      const glint=ball(neon,s*.162+.012,.754,.307,.023,.029,.019,g);
      lids.push([pupil,glint]);
      ball('#ff7144',s*.25,.659,.223,.101,.05,.049,g);
      for(let j=0;j<2;j++)ball(stripe,s*.333,.626+j*.09,.126,.103,.046,.134,g);
    }
    for(let i=-1;i<=1;i++)ball(stripe,.085*i,.965,.127,.059,.059,.207,g).rotation.x=.812;
    ball(eyes,0,.651,.303,.064,.047,.043,g);
    const tail=new T.CatmullRomCurve3([[-.12,.179,-.129],[-.39,.123,-.11],[-.582,.164,.066],[-.605,.318,.145],[-.537,.376,.205]].map(v=>new T.Vector3(...v)));
    put(new T.TubeGeometry(tail,32,.075,10,false),orange,0,0,0,g);
    ball(cream,-.537,.376,.205,.155,.155,.155,g);
  }
  function plant(x,z,s,y=0){
    const g=new T.Group();model.add(g);g.position.set(x,y,z);g.scale.setScalar(s);
    cyl(terracotta,0,.277,0,.233,.554,.331,g);
    cyl('#fa9a58',0,.506,0,.368,.112,.368,g);cyl('#5b3842',0,.562,0,.326,.029,.326,g);
    const cols=['#0c765a','#219978','#0fa572','#62b959','#9ad566'];
    for(let j=0;j<16;j++){
      const a=j*2.4,r=j<9?.289:.156,h=j<9?.18+rand()*.23:.41+rand()*.258;
      const v=new T.Vector3(r*cos(a),h,r*sin(a));
      let o=ball(cols[(j%5)],v.x,.538+v.y*.84,v.z,.217,v.length()*2,.132,g);
      o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());
    }
  }
  plant(3.42,1.18,1.15);plant(3.03,1.76,.641);plant(-1.496,1.67,.849);plant(-3.938,.96,1.235);
  plant(-3.057,.155,.676,3.85);plant(-2.578,.612,.417,3.85);
  plant(3.666,-2.36,1.44);
  // Purple rounded street base
  const base=new T.Group();scene.add(base);
  slab('#211b41',0,-.512,0,10.34,.67,8.52,.87,base);
  slab('#655588',0,-.207,0,10.42,.089,8.6,.882,base);
  slab('#312e54',0,-.114,0,10.41,.161,8.595,.879,base);
  slab('#766183',-.468,-.099,-.393,9.18,.13,7.355,.326,base);
  slab('#6a5c7f',-.468,-.036,-.393,8.956,.07,7.21,.225,base);
  for(let x=-4.537;x<=3.68;x+=.681){
    for(let z=-3.586;z<=2.88;z+=.706){
      if(x>-3.3&&x<2.68&&z>-3.1&&z<1.04)continue;
      box(['#807195','#867598','#817296','#86769b'][Math.floor(rand()*4)],x,-.008,z,.668,.022,.688,base);
    }
  }
  for(let i=0;i<6;i++)box('#f0cece',2.76-i*.458,-.031,3.773,.271,.011,.762,base);
  for(let i=0;i<5;i++)box('#d69b8a',4.62,-.03,2.16-i*1.347,.09,.011,.784,base);
  for(let i=0;i<4;i++)box('#cf967c',-4.39+i*1.25,-.03,3.838,.77,.011,.09,base);
  for(let i=0;i<4;i++)box('#ad90a7',-3+i*1.604,-.067,4.205,1.466,.014,.056,base);
  for(const [x,z] of [[-3.48,2.95],[3.731,2.741],[3.673,-.293]]){
    cyl('#363459',x,.347,z,.091,.673);
    cyl(basic('#ffd472'),x,.515,z,.098,.172);
    glow('#ffbe63',.76,x,.503,z,.576);
    cyl('#5c505f',x,.029,z,.161,.058);
    ball('#665667',x,.671,z,.184,.104,.184);
    shade(base,x,.01,z,.749,.62);
  }
  shade(base,-.14,.011,-.91,12.74,9.32);
  shade(base,.241,.016,2.081,1.712,.918,.93);shade(base,.351,.016,2.349,1.327,.84,.96);
  shade(base,-2.779,.014,1.829,3.13,2.14);
  for(const [x,z]of [[3.42,1.18],[3.03,1.76],[-1.49,1.671],[-3.938,.96],[3.66,-2.36]])shade(base,x,.011,z,1.7,1.4);
  point('#ffb742',1.87,[.59,1.76,2.996],3.7);
  glow('#ffac37',.622,.177,1.93,1.41,5.241,2.285);
  glow('#ffb336',.453,2.577,1.85,1.295,2.26,1.526);

  // Highlight reflected light around the window edges
  for(const [x,w] of [[-1.052,.206],[-.856,.067],[.041,.086],[1.551,.17],[1.73,.052],[2.235,.057]]){
    const m=new T.MeshBasicMaterial({color:'#ffeabc',transparent:true,opacity:.159,depthWrite:false,blending:T.AdditiveBlending});
    const o=box(m,x,1.338,1.209,w,2.121,.006);o.rotation.z=-.2685;o.castShadow=false;
  }
  for(const [z,w] of [[-1.189,.168],[-1.354,.05],[-.43,.074],[.485,.16]]){
    const m=new T.MeshBasicMaterial({color:'#ffeabc',transparent:true,opacity:.156,depthWrite:false,blending:T.AdditiveBlending});
    const o=box(m,3.101,1.338,z,.008,2.121,w);o.rotation.x=.2685;o.castShadow=false;
  }
  for(const x of [-2.58,-1.68,-.78,.12,1.02,1.92,2.82]){
    cyl(neon,x,2.806,1.556,.044,.12,.044);
    glow('#ffd53d',.82,x+.007,2.758,1.599,.42,.46);
  }
  for(const z of [-2.625,-1.725,-.825,.075,.975]){
    cyl(neon,3.412,2.806,z,.044,.12,.044);
    glow('#ffd53d',.82,3.432,2.758,z+.057,.42,.46);
  }
  for(const [x,z] of [[-3.057,.155],[-2.578,.612],[1.01,-1.721],[1.97,-1.713],[-.67,.648]])shade(model,x,3.865,z,2.24,1.77,.78,'#101632');
  for(let i=0;i<2;i++){
    const curve=new T.CatmullRomCurve3([[1.018+.94*i,4.061,-1.51],[1.018+.94*i,3.983,-1.285],[1.018+.94*i,3.915,-.87-.18*i],[1.153+.94*i,3.916,-.699-.181*i],[2.50+.145*i,3.916,-.699-.181*i],[2.681+.149*i,3.916,-.511-.18*i],[2.681+.149*i,3.855,.792]].map(p=>new T.Vector3(...p)));
    put(new T.TubeGeometry(curve,36,.033,6,false),'#4e7b8c',0,0,0);
  }
  // 背街的卸货门、通风窗与侧墙月牙灯箱。
  const walls=new T.Group();
  walls.name='背街';
  model.add(walls);
  box('#f1a878',cx,1.52,-3.061,6.52,2.62,.042,walls);
  box('#f5b982',-3.47,1.52,cz,.045,2.62,4.17,walls);
  for(let i=0;i<12;i++){
    const y=.34+i*.211;
    box('#e49f72',cx,y,-3.088,6.52,.024,.02,walls);
    box('#e49f72',-3.5,y,cz,.026,.024,4.16,walls);
  }
  for(const y of [.25,2.6]){
    box(jade,cx,y,-3.107,6.55,.13,.083,walls);
    box(jade,-3.52,y,cz,.083,.13,4.19,walls);
  }
  for(const x of [-3.46,3.02])box(stucco,x,1.54,-3.104,.162,2.63,.161,walls);
  box(stucco,-3.473,1.54,1.109,.16,2.63,.161,walls);
  box(wire,1.79,1.146,-3.136,1.33,2.31,.12,walls);
  box(jade,1.79,1.117,-3.207,1.17,2.20,.06,walls);
  box(neon,1.79,1.616,-3.243,.882,.829,.038,walls);
  box(stucco,1.41,.949,-3.292,.06,.318,.093,walls);
  slab('#bc747c',1.79,.07,-3.4,1.63,.128,.632,.07,walls);
  box(mint,1.79,2.39,-3.332,1.72,.098,.57,walls);
  for(const x of [-2.36,-.49]){
    box(wire,x,1.627,-3.135,1.434,1.07,.12,walls);
    box(neon,x,1.629,-3.203,1.27,.906,.037,walls);
    box(wire,x,1.629,-3.232,.058,.906,.041,walls);
    box(wire,x,1.78,-3.231,1.26,.058,.041,walls);
    box(jade,x,1.067,-3.324,1.568,.103,.456,walls);
  }
  cyl(jade,-3.571,1.613,-1.008,.853,.123,.853,walls).rotation.z=PI/2;
  const emblem=extrude(moon,neon,-3.659,1.613,-1.008,.126,.024,walls);
  emblem.scale.setScalar(.587);emblem.rotation.y=-PI/2;
  extrude(moon,basic('#ffde47'),0,0,-.172,.062,.015,sign);
  extrude(moon,basic('#fff394'),0,0,-.21,.027,.008,sign).scale.setScalar(.94);

  // Mirror the actual lit set into rippled rain-slick pavement.
  const refCamera=camera.clone();
  const mirror=new T.WebGLRenderTarget(1024,768);
  const pondColor=new T.Color('#8b6cca');
  function reflect(){
    const previous=renderer.getRenderTarget(), background=scene.background;
    refCamera.copy(camera);
    refCamera.position.y*=-1;
    refCamera.up.set(0,-1,0);
    refCamera.lookAt(controls.target.x,-controls.target.y,controls.target.z);
    base.visible=false;
    scene.background=pondColor;
    renderer.setRenderTarget(mirror);
    renderer.render(scene,refCamera);
    renderer.setRenderTarget(previous);
    base.visible=true;
    scene.background=background;
  }
  // 水洼按屏幕投影采样，缩放和旋转时倒影跟着店面走。
  const shader=new T.MeshBasicMaterial({color:'#8074ba',transparent:true,opacity:.16,depthWrite:false});
  shader.onBeforeCompile=program=>{
    program.uniforms.mirror={value:mirror.texture};
    program.vertexShader=`
      varying vec3 pos;
      varying vec4 projected;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.);
        pos=p.xyz;
        projected=projectionMatrix*viewMatrix*p;
        gl_Position=projected;
      }`;
    program.fragmentShader=`
      varying vec3 pos;
      varying vec4 projected;
      uniform sampler2D mirror;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
      float water(vec2 pt,vec2 center,vec2 scale){vec2 p=(pt-center)/scale;
        return 1.-smoothstep(.91,1.0,length(p)+.14*noise(pt*6.0)+.08*noise(pt*15.)-.11);}
      void main(){
        vec2 uv = projected.xy/projected.w*.5+.5;
        uv.x=1.-uv.x;
        vec2 p=pos.xz;
        float pond=water(p,vec2(-1.44,2.68),vec2(1.24,.48))+
                    water(p,vec2(-1.77,2.44),vec2(.57,.53))+
                    water(p,vec2(1.74,2.63),vec2(.96,.43))+
                    water(p,vec2(2.16,2.386),vec2(.89,.46))+
                    water(p,vec2(4.434,.51),vec2(.47,1.13));
        pond=clamp(pond,0.,1.);
        float rough=(1.-pond)*.8+.2;
        float jiggle=noise(uv*vec2(260.,550.))-.5, gr=hash(uv)-.5;
        uv.y+=.021*rough*jiggle+.012*rough*gr;
        uv.x+=.005*rough*gr;
        vec3 c=vec3(0.);
        for(int i=-3;i<=3;i++)
          c+=texture2D(mirror,uv+vec2(0.,.008*float(i)*rough)).rgb/7.;
        gl_FragColor=vec4(c*vec3(1.15,1.05,1.02),.28+pond*.41+.048*gr);
        #include <colorspace_fragment>
      }
    `;
  };
  const ripples=[];
  const floor=slab(shader,0,.017,0,10.365,.001,8.555,.874,base); floor.castShadow=false;floor.receiveShadow=false;floor.renderOrder=1;
  for (const [x,z,r] of [[-1.33,2.72,.166],[-2.14,2.52,.095],[2.28,2.443,.188],[4.36,.76,.212],[4.53,.319,.082],[1.34,2.68,.11]]){
    for(const k of [1,.61]){
      const o=put(new T.TorusGeometry(r*k,.0052,6,32,PI*1.75),new T.MeshBasicMaterial({color:'#fff0c4',transparent:true,opacity:.66,depthWrite:false}),x,.024,z,base);o.rotation.x=-PI/2;o.rotation.z=rand()*PI*2;o.renderOrder=2;ripples.push(o);
    }
  }

  for(const [x,z,w,d] of [[.36,2.222,1.479,.918],[.342,2.373,.917,.417],[-2.753,1.863,2.38,1.79],[3.42,1.181,1.621,1.463],[3.03,1.754,.93,.772],[-1.49,1.67,1.316,1.18],[3.666,-2.36,1.897,1.727]]){
    const o=shade(base,x,.0186,z,w,d,.69);o.renderOrder=4;
  }

// 镜头变化时才重新渲染倒影。
let aspect = camera.aspect;
controls.addEventListener('change',reflect);
reflect();
animate(t=>{
  if(camera.aspect!==aspect || camera.zoom!==Math.min(1,camera.aspect*.75)){
    aspect=camera.aspect;
    fit();
    reflect();
  }
  const blink=Math.min(1,Math.abs(t%4.1-2.1)*9);
  for(const [pupil,glint] of lids){
    pupil.scale.y=.0475*(.15+.85*blink);
    glint.visible=blink>.7;
  }
  stars.forEach((star,i)=>star.scale.setScalar(1+Math.sin(t*2.7+i*3)*.083));
  ripples.forEach((o,i)=>{
    const radius=(t*.78+Math.floor(i/2)*.614)%1;
    o.scale.setScalar(.36+radius*.91);
    o.material.opacity=.62*Math.sin(radius*PI);
  });
});
// 建筑与灯具位置固定，仅在首帧绘制阴影贴图。
renderer.shadowMap.autoUpdate=false;
// END_SCENE
