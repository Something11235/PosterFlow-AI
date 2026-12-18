import { BufferGeometry, Float32BufferAttribute } from 'three';
import { seed, PI, TAU } from './geometry.js';

const white='#fff3d9', navy='#243952', gold='#eca847', wood='#9f5739';
const front=[PI/2,0,0];

// A cutaway with strata around an irregular headland. The terrace is flat at
// 1.48 units so users can position houses and trees directly on the surface.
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
    const geo=new BufferGeometry();
    geo.setAttribute('position',new Float32BufferAttribute(data,3));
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

function sea({cyl,ring,box,c}) {
  const rnd=seed(97);
  cyl('#133852',[0,-0.53,0],4.11,4,0.24,80);
  cyl('#156581',[0,-0.30,0],4.19,4.11,0.24,80);
  cyl(c,[0,-0.096,0],4.21,4.19,0.192,80,null,'gloss');
  ring('#81e5e3',[0,-0.015,0],4.17,0.025);
  for(let i=0;i<80;i++){
    const a=rnd()*TAU,rad=2.8+rnd()*1.27;
    box(['#75e2dc','#d8fffa','#46bfd3'][i%3],[rad*Math.sin(a),0.017,rad*Math.cos(a)],[0.06+0.23*rnd(),0.013,0.018+rnd()*0.028],[0,0.18+rnd()*0.45,0]);
  }
  for(let i=0;i<16;i++){
    const a=i*TAU/16;
    ring('#68dfdc',[0,0.017,0],3.07+rnd()*0.38,0.014,[PI/2,0,a],null,0.06+rnd()*0.2);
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

function cabin({box,plate,c}) {
  box('#79564b',[0,0.09,0],[1.66,0.18,1.19]);
  plate('#ffdfa3',[[-0.78,0],[-0.78,0.94],[0,1.38],[0.78,0.94],[0.78,0]],1.11,[0,0.1,0]);
  for (const s of [-1,1]) {
    for(let i=0;i<5;i++)box(c,[s*(0.105+i*0.188),1.455-i*0.113,0],[0.264,0.112,1.42],[0,0,-0.54*s],0.023);
    box(white,[s*0.46,1.2,0.722],[1.12,0.074,0.04],[0,0,-0.54*s]);
    box(wood,[0.79*s,0.6,0],[0.07,0.55,0.48]);
    box('#ffc959',[0.83*s,0.6,0],[0.025,0.42,0.39],null,0,'glow');
    box(wood,[0.85*s,0.6,0],[0.03,0.43,0.036]);
  }
  box(wood,[-0.36,0.51,0.6],[0.4,0.82,0.1]);
  box('#25576a',[-0.36,0.502,0.65],[0.31,0.76,0.06]);
  box(wood,[0.32,0.65,0.594],[0.52,0.48,0.06]);
  box('#fff197',[0.32,0.65,0.631],[0.42,0.38,0.02],null,0,'glow');
  box(wood,[0.32,0.65,0.65],[0.04,0.42,0.02]);
  box(wood,[0.32,0.65,0.65],[0.44,0.035,0.03]);
  box('#885749',[0.47,1.39,-0.26],[0.21,0.66,0.22]);
  box('#714237',[0.47,1.7,-0.26],[0.27,0.1,0.27]);
}

function dock({cyl,box,c}) {
  for(let i=0;i<7;i++)box(i%2?c:'#e4a064',[0,0,0.72-i*0.24],[0.89,0.097,0.227]);
  for(let i=0;i<11;i++) box(i%2?c:'#e4a064',[0,(i+1)*0.14,-0.54-i*0.12],[0.8,0.133,0.16]);
  for(const x of [-0.38,0.38]) {
    for(const z of [-0.69,0.01,0.72]){
      cyl(wood,[x,-0.12,z],0.071,0.081,0.6,10);
      cyl(white,[x,0.13,z],0.077,0.077,0.055,10);
    }
    for(let i=0;i<4;i++)cyl(wood,[x,0.29+i*0.42,-0.54-i*0.36],0.041,0.041,0.58,8);
    box('#f0b172',[x,1.03,-1.08],[0.09,0.086,1.82],[0.86,0,0]);
  }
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
export const coast = { sea,cliff,lighthouse,cabin,dock,sailboat,pine,boulder,gull };
