// 标题：蓝雨天桥
// 用长焦镜头还原封面的等距构图，保留环绕、缩放和复位。
const T = THREE;
scene.clear();
const focus = new THREE.Vector3(0,2.51,0);
const direction = new THREE.Vector3(15.8,19.1,34.1).normalize();
const frameHeight = 12.36;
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
const world=new T.Group(), street=new T.Group(), xyz=(...args)=>new T.Vector3(...args);
world.name='蓝雨天桥';
street.name='夜雨街面';
 scene.add(world);
 let seed=38056;
 const rnd=()=>((seed=Math.imul(48271,seed)>>>0)/4294967296);
 function tex(w,h,draw) {
  const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h);
  const t=new T.CanvasTexture(c); t.colorSpace=T.SRGBColorSpace; return t;
 }
 scene.background=tex(1000,750,(c,w,h)=>{
   const g=c.createRadialGradient(485,335,40,485,300,610);
   g.addColorStop(0,'#45469b');g.addColorStop(.53,'#282969');g.addColorStop(1,'#0a1026');
   c.fillStyle=g; c.fillRect(0,0,w,h)
 });
 const localLight=new T.HemisphereLight(0xc7d4ff,0xc399f4,1.68);scene.add(localLight);
 const key=new T.DirectionalLight(0xcee3ff,1.66);key.position.set(-1,6,6);scene.add(key);
 const rim=new T.DirectionalLight(0x79acff,2.05);rim.position.set(4,5,-6);scene.add(rim);
 const mats={};
 const lit=c=>mats[c] ||= new T.MeshStandardMaterial({color:c,roughness:.72});
 const solid=c=>mats['a'+c] ||= new T.MeshBasicMaterial({color:c});
 function mesh(g,p,c,m=0,parent=world) {
  const a=new T.Mesh(g,typeof c==='object'?c:(m?solid(c):lit(c)));a.position.set(...p);parent.add(a);return a;
 }
 const unit=new T.BoxGeometry();
 function box(p,s,c,m=0,parent=world,r=[0,0,0]) {
  const a=mesh(unit,p,c,m,parent);a.scale.set(...s);a.rotation.set(...r);return a;
 }
 const dark=0x142249,night=0x090e2a,mid=0x25346c,trim=0x5f76b2,cyan=0x36edff,white=0xb7f8ff,pink=0xff49b4,gold=0xffb351,amber=0xffe897;
 const shaft=(p,r,h,c,m=0,parent=world,rot=[0,0,0],n=16)=>{const a=mesh(new T.CylinderGeometry(r,r,h,n),p,c,m,parent);a.rotation.set(...rot);return a};
 function line(a,b,r,c,m=0,parent=world){
   const p=xyz(...a),q=xyz(...b),v=q.clone().sub(p),l=shaft(p.lerp(q,.5).toArray(),r,v.length(),c,m,parent,[0,0,0],7);
   l.quaternion.setFromUnitVectors(xyz(0,1,0),v.normalize()); return l;
 }
 const auraTex=tex(128,128,(c,w,h)=>{
    const g=c.createRadialGradient(64,64,0,64,64,64);
    for (const [k,v] of [[0,1],[.12,.65],[.29,.33],[.6,.095],[1,0]])g.addColorStop(k,'rgba(255,255,255,'+v+')');
    c.fillStyle=g;c.fillRect(0,0,w,h);
 });
 function aura(p,c,s=1,a=.5,parent=world,sy=s){
   const sp=new T.Sprite(new T.SpriteMaterial({map:auraTex,transparent:true,opacity:a,color:c,depthWrite:false,blending:T.AdditiveBlending}));sp.position.set(...p);sp.scale.set(s,sy,1);parent.add(sp);
 }
 function slab(p,w,h,d,c,s=.38,parent=street) {
   const a=w/2,b=d/2;
   const sh=new T.Shape();sh.moveTo(-a+s,-b);
   sh.lineTo(a-s,-b);sh.quadraticCurveTo(a,-b,a,-b+s);sh.lineTo(a,b-s);sh.quadraticCurveTo(a,b,a-s,b);
   sh.lineTo(-a+s,b);sh.quadraticCurveTo(-a,b,-a,b-s);sh.lineTo(-a,-b+s);sh.quadraticCurveTo(-a,-b,-a+s,-b);
   const g=new T.ExtrudeGeometry(sh,{depth:h,bevelEnabled:false,curveSegments:6});
   g.rotateX(-Math.PI/2);g.translate(0,-h/2,0);mesh(g,p,c,0,parent);
 }
 slab([0,-.30,0],10.8,.58,10,night);
 slab([0,-.17,0],10.81,.038,10.01,solid(0x5363a3));
 slab([0,-.062,0],10.83,.12,10.02,0x334174);
 for(const s of [-1,1]){
   slab([3.836*s,.05,0],3.128,.105,9.998,0x303768,.23);
   for(let i=0;i<25;i++)box([s*2.33,.09,-4.77+i*.397],[.145,.125,.371],i%3===0?0x66739a:0x536195,0,street);
   for(let i=0;i<10;i++)box([s*3.82,.106,-4.1+i*.881],[2.64,.002,.019],0x1b2848,0,street)
 }
 const backWalls=[];
 function tower(x,z,w,d,h,body,glow,cols,storeys,idx){
   const front=z+d/2, right=x+w/2;
   box([x,h/2,z],[w,h,d],body);box([x,h,z],[w+.09,.12,d+.09],mid);
   box([x,h+.065,z],[w-.21,.03,d-.21],dark);
   const shift=(h-.39)/storeys;
   const fac=(axis,u,width,n,side=1)=>{
     const cell=(width-.3)/n;
     const bx=(sx,sy,sw,sh,c,m=0,dep=.02,off=.015)=>box(axis?[u+side*off,sy,z+sx]:[x+sx,sy,u+side*off],axis?[dep,sh,sw]:[sw,sh,dep],c,m);
     bx(0,h/2,width-.18,h-.32,night,1);
     for(let i=0;i<storeys;i++){
       const cy=.28+shift*(i+.45);const bias=rnd();
       for(let j=0;j<n;j++){
         const rr=rnd();
         const tint=rr<.36?0x243579:rr<.57?0x32499b:rr<.72?0x346ae2:rr<.84?glow:rr<.9?0x72bdff:rr<.95?0xffce89:0xff8baf;
         bx((j-(n-1)/2)*cell,cy,cell*(idx===2?.5:.79),shift*(idx===1?.74:.52),bias>.9?glow:tint,1,.04,.027)
       }
       if(i%3===0)bx(0,cy-shift*.47,width,.045,mid,0,.13,.045);
     }
     for (const dir of [-1,1]) bx(dir*(width/2-.08),h/2,.13,h+.04,body,0,.14,.04);
   };
   fac(0,front,w,cols);fac(1,right,d,Math.max(2,Math.round(cols*d/w)));
   // 四面都有窗，保留原主视角的窗灯顺序后再补背面。
   backWalls.push(()=>{
     fac(0,z-d/2,w,cols,-1);
     fac(1,x-w/2,d,Math.max(2,Math.round(cols*d/w)),-1);
   });
   if(idx%2===0) {
     box([x-w*.4,h*.57,front+.12],[.065,h*.87,.085],glow,1);
     for(let j=0;j<4;j++)aura([x-w*.4,h*(.43+j*.15),front+.19],glow,.95,.38);
   }
   if(idx!==0){
    box([x-w*.11,h+.245,z-d*.11],[w*.49,.38,d*.56],0x4c5b9d);
    for(let a=0;a<4;a++)box([x-w*.11,h+.16+a*.072,z+d*.18],[w*.39,.028,.04],night);
    if(idx%2===1){
      const px=x+w*.3;
      shaft([px,h+.58,z],.028,1.11,trim);
      shaft([px,h+.30,z],.067,.60,mid);
      shaft([px,h+1.15,z],.043,.08,0xff5273,1);
      aura([px,h+1.16,z],0xff356f,.73,.8);
    }
   }
 }
 tower(-4,-3.74,2.35,2.09,3.5,0x334382,0x59cefc,5,7,4);
 tower(-.97,-4.03,2.98,1.62,3.8,0x485baf,0x91baff,7,8,2);
 tower(.97,-4.34,1.26,.99,4.48,0x314489,0xff73c1,3,9,2);
 tower(2.94,-3.67,2.14,2.03,5.49,0x2c4184,0x57d8ff,4,10,3);
 tower(4.62,-3.42,1.05,2.36,3.76,0x553889,0xff9392,3,8,1);
 tower(3.80,-1.52,2.54,1.95,3.64,0x3f4a96,0x5be7ff,6,6,4);
 tower(-3.86,-1.19,2.57,2.66,4.57,0x474083,0xff83c2,5,8,0);
 // Roof-mounted orbit sign, double luminous tubing over steel supports.
 const sign=new T.Group();sign.name="霓虹招牌";world.add(sign);
 sign.position.set(-3.93,5.94,-1.18);sign.rotation.y=.25;
 for(const u of [-.66,.66]){box([u,-.99,-.09],[.105,.81,.1],trim,0,sign);}
 for(const [r,t,z,c] of [[1.29,.10,-.08,0x864a9e],[1.3,.059,.08,pink],[1.3,.025,.129,0xffd5fa],[1.045,.026,.07,0xff7dbb]]){
   mesh(new T.TorusGeometry(r,t,12,96),[0,0,z],c,1,sign)
 }
 for (let i=0;i<38;i++) {
    const r=i*Math.PI/19;
    aura([1.29*Math.cos(r),1.29*Math.sin(r),.18],0xff2685,1.36,.63,sign)
 }
 aura([0,0,0],pink,5,.43,sign);
 for(let t=0;t<3;t++){
   const clr=[0xff2185,0x0bdcff,0xffcb66][t];
   const x=[-3.86,3.73,-.9][t],z=[.33,-.43,-3.14][t],y=[2.7,2.66,2.78][t];
   box([x,y,z],[1.9,.22,.16],dark);
   box([x,y,z+.086],[1.79,.122,.025],clr,1);aura([x,y,z+.18],clr,2.44,.56,world,.8)
 }
 // Covered footbridge, lined in copper.
 const bz=.36;
 for (const s of [-1,1]) {
  box([s*2.56,1,bz],[.47,2,.73],0x474686);
  box([s*2.56,1,bz+.38],[.108,2,.057],cyan,1);
 }
 box([0,1.89,bz],[6.09,.30,1.21],dark);
 box([0,1.99,bz],[6.21,.1,1.29],trim);
 box([0,1.765,bz+.63],[5.99,.048,.048],gold,1);
 box([0,2.43,bz-.44],[5.83,.747,.09],0x34bacc,1);
 for(let j=0;j<14;j++){
    const u=(j-6.5)*.419;
    box([u,2.44,bz+.52],[.405,.794,.055],j%3===1?0x248db9:0x2db8c9,1);
    box([u,2.586,bz+.55],[.366,.196,.015],j%4===0?0xffcb77:0xffebaa,1);
    box([u,2.267,bz+.55],[.366,.25,.009],0x44eafa,1);
    box([u,2.41,bz+.56],[.36,.026,.03],0x007da5,1);
    box([u+.2,2.45,bz+.58],[.023,.79,.064],0x31518c);
 }
 box([0,2.879,bz],[6.23,.156,1.27],0x285383);
 box([0,2.93,bz],[6.09,.064,1.01],0x3e9ac4);
 for(let j=0;j<8;j++)box([(j-3.5)*.832,2.956,bz],[.066,.044,1.21],0x74cae9)
 for(const s of [-1,1]) {
   box([0,2.82,bz+.66*s],[6.26,.083,.049],cyan,1);
   box([0,2.05,bz+.66*s],[6.26,.086,.049],cyan,1);
 }
 for(let i=-3;i<=3;i++) {
   const x=i*.828;
   line([x-.42,2.052,bz+.62],[x+.42,2.79,bz+.62],.042,0x25507a);
   aura([x,2.46,bz+.73],cyan,1.65,.23)
   aura([x,1.81,bz+.78],0xff923f,1.33,.34)
 }
 // Left descending staircase.
 for(let i=0;i<11;i++) {
   const h=1.96-.174*i,z=bz+.764+.227*i;
   box([-3.01,h/2,z],[.929,h,.226],0x3c4d89);
   box([-3.01,h,z+.115],[.922,.033,.031],0x74ddff,1);
 }
 for(const x of [-3.45,-2.56]){
   for(let i=0;i<=10;i+=2)shaft([x,2.18-.174*i,bz+.764+.227*i],.021,.472,trim);
   line([x,2.42,bz+.76],[x,.66,bz+3.08],.031,white,1)
 }
 // Rain cafe facade and glowing eaves.
 for(const [x,w,z,h] of [[4.08,2.2,1.05,2.27],[-4.485,1.28,1.16,2.11]]) {
   const edge=z+1.04;
   box([x,h/2,z],[w,h,2],0x453471);
   box([x,.97,edge],[w-.32,1.26,.052],gold,1);
   for(let j=0;j<4;j++) {
     box([x+(.5-j/3)*(w-.3),.962,edge+.05],[.065,1.404,.074],dark);
     box([x-w*.5-.01,.864,z+(.5-j/3)*1.694],[.035,1.24,.068],dark);
   }
   box([x-w*.5-.006,.89,z],[.012,1.12,1.64],0xff7336,1);
   box([x,1.27,edge+.049],[w-.25,.049,.025],night);
   box([x,1.68,edge+.12],[w,.141,.48],mid);
   box([x,1.69,edge+.37],[w,.091,.028],0xff80b1,1);
   for(let j=0;j<3;j++)aura([x+(j-1)*.41,1.29,edge+.18],0xff8033,1.61,.64)
   box([x,h+.04,z],[w+.08,.1,2.05],trim);
   box([x,h+.11,z],[w-.13,.04,1.84],mid);
   box([x,h+.25,z],[w*.68,.31,.6],0x4655a5);
   for(let j=0;j<4;j++) box([x,h+.41,z-.21+j*.128],[w*.52,.024,.062],dark);
 }
 // Vending machine.
 box([-4.64,.78,3.13],[.744,1.36,.58],0xd74185);
 box([-4.64,1.006,3.437],[.631,.674,.025],0x5dddef,1);
 for(let i=0;i<3;i++) for(let j=0;j<4;j++)box([-4.858+j*.145,.804+i*.208,3.454],[.077,.12,.033],[0xba3a78,0xffba45,0x155589][(j+i)%3],1);
 box([-4.64,.414,3.44],[.51,.14,.04],night);
 aura([-4.64,1,3.48],cyan,1.13,.42);
 // Street lamps.
 for(const [x,z,h] of [[-2.59,4.26,2.163],[2.62,2.55,2.45],[2.58,-1.93,2.1]]){
   shaft([x,h/2,z],.039,h,dark);shaft([x,.26,z],.083,.293,mid);
   const u=x-Math.sign(x)*.525;
   line([x,h-.3,z],[u,h,z],.041,mid);
   box([u,h,z],[.527,.127,.24],dark);
   box([u,h-.072,z],[.469,.064,.15],amber,1);
   aura([u,h-.07,z+.064],0xffaf36,1.51,.94);
 }
 // Yellow cab.
 const cab=new T.Group();cab.name="黄色出租车";world.add(cab);cab.position.set(.83,0,2.45);cab.scale.setScalar(1.05);
 const paint=0xffae0b,glass=0x0f2d5e;
 box([0,.271,0],[1.306,.279,2.25],0xb2680c,0,cab);
 box([0,.459,0],[1.365,.347,2.254],paint,0,cab);
 box([0,.683,-.12],[1.061,.175,1.163],glass,1,cab);
 for(let s of [-1,1]) {
   box([0,.808,-.101+.632*s],[1.042,.45,.052],0x254d88,1,cab,[-s*.549,0,0]);
   box([s*.546,.81,-.102],[.051,.42,1.22],glass,1,cab,[0,0,.155*s]);
   for(let k of [-1,1])box([s*.526,.823,-.106+k*.63],[.062,.451,.076],paint,0,cab,[-k*.549,0,.124*s]);
   box([s*.556,.776,-.11],[.041,.42,.066],paint,0,cab,[0,0,.15*s]);
   box([s*.69,.711,.452],[.16,.085,.163],paint,0,cab);
   box([s*.687,.439,0],[.016,.07,2.15],night,1,cab);
   for(let k of [-1,1]) {
    shaft([s*.647,.226,.708*k],.223,.15,night,0,cab,[0,0,Math.PI/2]);
    shaft([s*.73,.226,.708*k],.123,.025,trim,0,cab,[0,0,Math.PI/2]);
   }
   box([s*.472,.502,1.147],[.303,.135,.044],0xfffdcf,1,cab);
   aura([s*.472,.502,1.224],0xffdf7e,1.182,.88,cab);
 }
 box([0,1.009,-.10],[1.076,.087,1.111],paint,0,cab);
 box([0,1.124,-.06],[.432,.14,.189],amber,1,cab);
 box([0,.298,1.137],[.682,.107,.03],night,0,cab);
 box([0,.458,1.142],[.462,.171,.021],dark,0,cab);
 box([0,.421,1.163],[.21,.086,.038],0xffecb1,1,cab);
 // Rain umbrellas.
 function umbrella(x,z,c){
    shaft([x,.392,z],.078,.464,dark);
    shaft([x,.669,z],.015,.379,trim);
    for(let i=0;i<10;i++){
      const seg=new T.CylinderGeometry(.021,.393,.221,1,1,true,i*Math.PI/5,Math.PI/5);
      mesh(seg,[x,.81,z],i%2===0?c:0xff7591,1);
    }
    shaft([x,.922,z],.028,.052,dark);
 }
 umbrella(3.11,3.27,0xe91f67);
 umbrella(-3.55,4.09,0xde2056);
 // Light grazes from the street signs and the pedestrian crossing.
 function lamp(p,c,l,d) {
   const o=new T.PointLight(c,l,d,1.65);o.position.set(...p);scene.add(o)
 }
 lamp([-3.55,5.32,-.82],0xff20a8,6,3.55);
 lamp([-2.45,1.64,1.39],0x0ddaff,3,2.78);
 lamp([2.5,2.3,.41],0x22f3ff,3,2.6);
 lamp([.44,2.28,3.89],0xffdf79,2.34,2.93);
 lamp([3.81,1.22,2.54],0xff7c20,3.61,2.72);
 lamp([-4.24,1.42,2.79],0xe22d64,2.31,2.71);
 function halo(x,y,z,s,w,col,op=1){
   const mat=new T.MeshBasicMaterial({color:col,map:auraTex,transparent:true,opacity:op,blending:col===0?T.NormalBlending:T.AdditiveBlending,depthWrite:false});
   const g=mesh(new T.PlaneGeometry(s,w),[x,y,z],mat,0,street);g.rotation.x=-Math.PI/2;
 }
 for (const [x,z,w,d] of [[.83,2.59,2.1,3.5],[3.11,3.27,.92,.97],[-3.55,4.09,.9,.91],[-4.64,3.12,.99,.96],[-3.03,3.44,1.11,.8],[0,.49,5.84,2.62]])halo(x,.052+(Math.abs(x)>2?.064:0),z,w,d,0,.95)
 halo(.83,.059,3.91,2.32,2.17,0xffbb56,.52);
 for(const [x,z] of [[3.11,3.27],[-3.55,4.09]]){
   for (const s of [-1,1]) {
    box([x+.069*s,.247,z-.05*s],[.063,.224,.075],night)
    box([x+.069*s,.129,z-.05*s+.032],[.068,.07,.122],0x020821)
   }
 }
 // Directional flow markers and curb bollards at the crosswalk.
 for (const s of [-1,1]) {
  for(let i=0;i<4;i++) {
    const x=s*(2.73+i*.416);
    shaft([x,.284,4.656],.042,.364,dark);
    shaft([x,.415,4.656],.044,.052,0xffb360,1);
  }
 }
 for(let i=0;i<4;i++){
   box([-1.07,.028,2.03+i*.27],[.361,.022,.034],0x84b4f7,1,street,[0,-.57,0]);
   box([-1.37,.028,2.03+i*.27],[.361,.022,.034],0x84b4f7,1,street,[0,.57,0]);
 }
 // Pink abstract symbol on the side of a corner diner.
 for(let i=0;i<3;i++)box([5.207,1.132+i*.31,1.08],[.058,.11,.46+i*.312],0xee41b4,1);
 aura([5.28,1.565,1.015],0xff269f,1.89,.58)

 // Windshield glints and chrome side trim.
 for (const s of [-1,1]) {
    line([.56*s,.635,.638],[.513*s,.976,.43],.027,paint,0,cab);
    line([.56*s,.635,-.837],[.513*s,.976,-.604],.027,paint,0,cab);
    box([.574*s,.635,-.118],[.053,.034,1.456],paint,0,cab);
    box([.57*s,.80,-.1],[.041,.413,.049],paint,0,cab,[0,0,.12*s]);
 }
 for (const i of [-1,1]){
   box([0,.79+i*.093,.561-i*.056],[.973,.032,.014],0x3376b4,1,cab,[-.549,0,0])
 }
 for(const [x,z,c] of [[-1.87,1.6,0x00fee9],[-1.54,1.13,0xff3e8e],[1.76,.89,0x18ffe9]]){
   halo(x,.053,z,.531,3.921,c,.29)
 }
 // One true reflection pass plus softly scattered ripples in the asphalt.
 scene.add(street);
 const target=new T.WebGLRenderTarget(1024,768);
 function reflect(){
   const previous=renderer.getRenderTarget();
   world.scale.y=-1;
   street.visible=false;
   renderer.setRenderTarget(target);
   renderer.render(scene,camera);
   renderer.setRenderTarget(previous);
   street.visible=true;
   world.scale.y=1;
 }
 // 保留 GLB 导出用的沥青底色，预览中叠加实时倒影。
 const mat=new T.MeshBasicMaterial({color:0x233876});
 mat.onBeforeCompile = shader=>{
  shader.uniforms.t={value:target.texture};
  shader.vertexShader=`
  varying vec2 vUV; varying vec4 proj;
  void main(){vUV=uv;proj=projectionMatrix*modelViewMatrix*vec4(position,1.0);gl_Position=proj;}`;
  shader.fragmentShader=`
  uniform sampler2D t; varying vec2 vUV; varying vec4 proj;
  float hash(float x){return fract(sin(x*57.857)*947.051);}
  void main(){
   vec2 st=proj.xy/proj.w*.5+.5;
   float r1=hash(floor(st.y*679.0)+.1*floor(st.x*26.0));
   float r2=hash(floor(st.y*950.0)-.15*floor(st.x*64.0));
   st.x+=(r1-.5)*.015; st.y+=(r2-.5)*.024;
   vec3 cc=texture2D(t,st).rgb*(.32+r1*.38)+vec3(.008,.016,.08);
   vec3 l=vec3(.016,.045,.178);
   cc+=l*(.23+.324*r2);
   gl_FragColor=vec4(cc,1.);
   #include <colorspace_fragment>
  }`;
 };
 const road=mesh(new T.PlaneGeometry(4.6,10),[0,.012,0],mat,0,street);road.rotation.x=-Math.PI/2;
 for(const s of [-1,1])box([2.108*s,.021,0],[.047,.014,9.901],0x7b8bdd,1,street);
 for(let i=0;i<10;i++)box([(i-4.5)*.396,.024,4.354],[.217,.018,.78],0x7c96ca,1,street);
 for(let i=0;i<8;i++)box([-.188,.019,-4.3+i*1.071],[.044,.012,.489],0xf59a67,1,street);
 const rings=[];
 for(let i=0;i<54;i++){
    const x=rnd()*4.119-2.054,z=rnd()*10-5;
    const ring=mesh(new T.RingGeometry(.083,.091,22),[x,.043,z],i%5===0?0x8ca6e0:0x4867b5,1,street);
    ring.rotation.x=-Math.PI/2;rings.push([ring,.375+rnd()*.91]);
 }
 // 用一个实例网格绘制雨丝，落到地面后从上方重新飘入。
 const rain=new T.InstancedMesh(new T.CylinderGeometry(.0061,.0061,1,5),solid(0xffffff),264);
 rain.name='斜雨';
 const drop=new T.Object3D(), rainPath=[];
 drop.rotation.z=-Math.atan(.322);
 rain.frustumCulled=false;
 rain.instanceMatrix.setUsage(T.DynamicDrawUsage);
 for(let i=0;i<rain.count;i++){
   rainPath.push([rnd()*11.2-5.6,rnd()*6.4,rnd()*9.75-4.85,.062+rnd()*.19]);
   rain.setColorAt(i,new T.Color(i%6===0?0x75c6ef:0x6287e7));
 }
 street.add(rain);
 for(const finish of backWalls) finish();
 // 窗格和路缘大量复用，按材质成批绘制。
 for(const parent of [world,street]){
   const groups=new Map();
   for(const obj of parent.children){
     if(obj.geometry!==unit) continue;
     if(!groups.has(obj.material)) groups.set(obj.material,[]);
     groups.get(obj.material).push(obj);
   }
   for(const [material,objects] of groups){
     if(objects.length<5) continue;
     const batch=new T.InstancedMesh(unit,material,objects.length);
     objects.forEach((obj,i)=>{
       obj.updateMatrix();
       batch.setMatrixAt(i,obj.matrix);
       parent.remove(obj);
     });
     parent.add(batch);
   }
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
  rainPath.forEach(([x,y,z,len],i)=>{
    const fall=(t*(3.2+len*6)+y)%6.4;
    drop.position.set(x+.322*(3.2-fall),6.4-fall+len*.5,z);
    drop.scale.y=len*1.05;
    drop.updateMatrix();
    rain.setMatrixAt(i,drop.matrix);
  });
  rain.instanceMatrix.needsUpdate=true;
  rings.forEach(([o,r],i)=>o.scale.setScalar(r*(.2+(t*1.25+i*.618)%1)));
});
// END_SCENE
