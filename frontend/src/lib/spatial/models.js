import { PI, TAU, seed } from './geometry.js';
import { coast } from './coast.js';

const chalk='#f5f4e6', dark='#22334d', brass='#f7a442', blue='#75f6ff', windowPlane=[0,0,0];
const front=[PI/2,0,0];

function windmill({box,cyl,orb,c}) {
  cyl('#f4dbb0',[0,1.18,0],0.59,0.88,2.36,12);
  cyl(c,[0,2.64,0],0,0.94,0.8,14);
  box('#915c47',[0,0.43,0.84],[0.46,0.88,0.11],null,0.05);
  cyl(dark,[0,2.29,0.8],0.17,0.17,0.6,14,front);
  orb(brass,[0,2.29,1.1],0.25);
  for(let i=0;i<4;i++) {
    const a=i*PI/2+0.55;
    box('#995936',[Math.cos(a)*0.95,2.29+Math.sin(a)*0.95,1.07],[1.82,0.078,0.066],[0,0,a]);
    box(chalk,[Math.cos(a)*1.17+0.132*Math.sin(a),2.29+Math.sin(a)*1.17-0.132*Math.cos(a),1.036],[1.38,0.27,0.04],[0,0,a]);
  }
}

function maple({line,orb,c}) {
  const rnd=seed(12);
  const bark='#583640';
  line(bark,[0,-0.04,0],[-0.16,1.36,0],0.14);
  for(let i=0;i<7;i++){
    const a=i*TAU/7;
    const d=i===0?0:0.67+rnd()*0.36;
    const tip=[d*Math.sin(a),i===0?2.56:1.53+rnd()*0.76,Math.cos(a)*d];
    line(bark,[-0.09,0.77,0],tip,0.084);
    for(let j=0;j<5;j++){
      const b=j*TAU/5;
      const p=[tip[0]+0.34*Math.sin(b),tip[1]+rnd()*0.41,tip[2]+0.34*Math.cos(b)];
      orb(j===2?'#ffc9cf':c,p,[0.68+rnd()*0.42,0.63+rnd()*0.4,0.75],[a,b,0],null,true);
    }
  }
}
function gate({cyl,box,line,c}) {
  for(const sign of [-1,1]) {
    const x=sign*1.14;
    cyl(c,[x,1.36,0],0.113,0.148,2.72,16,[0,0,sign*0.058]);
    cyl(dark,[x+sign*0.068,0.24,0],0.174,0.18,0.48,16);
    cyl(brass,[x+sign*0.068,0.49,0],0.156,0.16,0.048,16);
    line(dark,[1.39*sign,2.84,0],[1.94*sign,2.95,0],0.109);
  }
  box(c,[0,2.17,0],[3.16,0.15,0.19]);
  box(c,[0,2.68,0],[3.54,0.19,0.22]);
  box(dark,[0,2.82,0],[3.1,0.14,0.31]);
  box(brass,[0,2.47,0.148],[0.34,0.6,0.085]);
  box(dark,[0,2.47,0.195],[0.26,0.53,0.034]);
}
function lantern({cyl,box,orb,c}) {
  cyl(c,[0,0.12,0],0.19,0.28,0.24,6);
  cyl(c,[0,0.42,0],0.094,0.095,0.6,8);
  cyl(c,[0,0.74,0],0.24,0.16,0.16,6);
  box('#ffd47b',[0,0.98,0],[0.29,0.33,0.29],null,0,'glow');
  for (const x of [-0.15,0.15]) for(const z of [-0.15,0.15]) box(dark,[x,0.98,z],[0.032,0.37,0.032]);
  cyl(c,[0,1.24,0],0.06,0.39,0.23,6);
  orb(c,[0,1.39,0],0.13);
}
function cloud({orb,c}) {
  orb(c,[0,0,0],[1.8,0.63,0.89]);
  orb(c,[0.4,0.12,0],[0.92,0.68,0.92]);
  orb(c,[-0.2,0.21,-0.1],0.91);
}

function robot({box,cyl,orb,line,ring,c}) {
  // Soft ceramic explorer with inset optics, boot soles and articulated limbs.
  for(const s of [-1,1]){
    box(dark,[0.34*s,0.31,0],[0.36,0.49,0.34],null,0.1);
    box(dark,[0.36*s,0.076,0.07],[0.516,0.143,0.664],null,0.061);
    box(chalk,[0.36*s,0.193,0.084],[0.51,0.27,0.66],null,0.116);
    box(c,[0.36*s,0.18,0.407],[0.31,0.081,0.035],null,0.015);
    orb(dark,[s*0.649,1.05,0],0.32);
    const a=s===1?[0.73,0.7,0.28]:[-0.96,1.21,0.14];
    const b=s===1?[0.69,0.48,0.4]:[-1.21,1.71,0.38];
    line(dark,[s*0.64,1.05,0],a,0.124);
    orb('#466381',a,0.28);
    line(chalk,a,b,0.168,null,22);
    orb(c,b,0.37);
    for(let i=-1;i<=1;i++) {
      const finger=[b[0]+0.12*i-s*0.081,b[1]-s*0.24,b[2]+0.09];
      line(dark,b,finger,0.058);
      orb(dark,finger,0.114);
    }
    orb(dark,[s*0.95,1.984,-0.018],[0.33,0.59,0.58]);
    cyl(c,[s*1.089,1.984,-0.018],0.228,0.228,0.082,24,[0,0,PI/2]);
    cyl(chalk,[s*1.141,1.984,-0.018],0.146,0.146,0.036,24,[0,0,PI/2]);
  }
  box(dark,[0,0.91,-0.398],[1.12,0.88,0.65],null,0.16);
  box(c,[0,0.91,-0.62],[0.89,0.58,0.47],null,0.12);
  box(c,[0,0.88,0],[1.22,0.93,0.86],null,0.237);
  box(chalk,[0,0.912,0.368],[0.84,0.51,0.191],null,0.094);
  box(dark,[0,0.912,0.445],[0.661,0.336,0.095],null,0.058);
  for(let i=0;i<3;i++)box(i<2?blue:c,[-0.188+i*0.187,0.913,0.494],[0.108,0.171,0.018],null,0.008,'glow');
  cyl(dark,[0,1.361,0],0.383,0.342,0.28);
  box(c,[0,1.99,0],[1.93,1.28,1.28],null,0.426);
  box('#d2dce6',[0,1.963,0.27],[1.899,1.172,0.958],null,0.409);
  box('#101f37',[0,1.964,0.465],[1.763,1.045,0.713],null,0.333,'gloss');
  for(const x of [-0.34,0.34]) {
    box(blue,[x,1.987,0.826],[0.126,0.286,0.062],null,0.053,'glow');
    orb('#ffab67',[x*1.37,1.78,0.8],[0.14,0.049,0.056]);
  }
  ring(blue,[0,1.955,0.821],0.097,0.018,[0,0,PI+0.54],'glow',PI-1.08);
  box('#446589',[0.37,2.57,-0.076],[0.26,0.213,0.26],null,0.086);
  line('#355674',[0.37,2.65,-0.076],[0.51,3.012,-0.076],0.034);
  orb('#ff6a38',[0.51,3.012,-0.076],0.219,null,'glow');
}
function pad({box,ring,cyl,c}) {
  cyl(dark,[0,0.095,0],1.88,1.79,0.18,48);
  cyl(c,[0,0.269,0],1.77,1.856,0.18,48);
  ring(blue,[0,0.163,0],1.87,0.02,undefined,'glow');
  for(let i=0;i<16;i++){
    const a=i*PI/8;
    box(i%4 ? '#afc2cc':brass,[Math.sin(a)*1.62,0.361,Math.cos(a)*1.62],[0.045,0.013,0.116],[0,a,0]);
  }
  ring('#adc7d5',[0,0.356,0],1.41,0.012);
  ring('#263d56',[0,0.356,0],1.33,0.02);
}
function planet({orb,ring,c}) {
  orb(c,[0,0,0],1.02);
  ring('#fef2ca',[0,0,0],0.764,0.049);
  ring(c,[0,0,0],0.881,0.013);
}
function rocket({cyl,orb,ring,plate,c}) {
  cyl('#2c4057',[0,0.56,0],0.29,0.36,0.3,24);
  cyl(brass,[0,0.377,0],0.274,0.062,0.49,20,null,'glow');
  cyl(c,[0,0.743,0],0.49,0.406,0.18);
  cyl('#f4f0de',[0,1.566,0],0.49,0.49,1.48,32,null,'gloss');
  cyl(c,[0,2.76,0],0,0.5,0.936,32);
  for(const y of [0.91,1.106,2.215])ring(c,[0,y,0],0.479,0.025);
  cyl(dark,[0,1.745,0.47],0.26,0.26,0.153,24,front);
  ring(brass,[0,1.745,0.552],0.223,0.033,windowPlane);
  orb('#278fc7',[0,1.745,0.558],[0.385,0.385,0.145],null,'gloss');
  orb(chalk,[-0.07,1.81,0.622],0.068);
  for(const a of [0,PI,PI*0.5])plate(c,[[0.4,1.42],[0.94,0.78],[0.94,0.23],[0.4,0.706]],0.166,[0,0,0],[0,a,0],null,0.025);
}

export const PREFABS={...coast,windmill,maple,gate,lantern,cloud,robot,pad,planet,rocket};
