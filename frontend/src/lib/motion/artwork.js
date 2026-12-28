// All coordinates are derived from the chosen layout. The subject and typography use separate safe areas.
export const clamp=x=>Math.max(0,Math.min(1,x));
const ease=x=>{const t=clamp(x);return t*t*(3-2*t);};
const tau=Math.PI*2;
const ellipse=(ctx,x,y,w,h,fill)=>{ctx.beginPath();ctx.ellipse(x,y,w,h,0,0,tau);ctx.fillStyle=fill;ctx.fill();};
function grad(ctx,x1,y1,x2,y2,...colors){
  const g=ctx.createLinearGradient(x1,y1,x2,y2);
  colors.forEach((c,i)=>g.addColorStop(i/(colors.length-1),c));
  return g;
}
function glow(ctx,x,y,r,color){
  const g=ctx.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+"00");
  ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
}
function rounded(ctx,x,y,w,h,r,fill){
  ctx.fillStyle=fill;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();
}

export function layout(w,h,shot,progress,sound){
  const tall=w<h,square=w===h,close=/特写|微距/.test(shot.camera);
  const motion=ease((progress-.035)/.64),settle=ease((progress-.69)/.31);
  const direction=/拉远|拉开/.test(shot.camera)?-1:1;
  const centered=shot.goal==="落版";
  const x=w*(tall?.472:square?.49:centered?.672:.705),y=h*(tall?.498:square?.527:shot.goal==="建立"?.418:.49);
  const base={"建立":.71,"引入":.94,"变化":.68,"落版":.81}[shot.goal]||1;
  const scale=(tall?w*.703:square?w*.561:h*.713)*base*(close?1.08:1)
    *(1+direction*(motion-.4)*.079+settle*.015+sound.bass*.023+sound.attack*.009);
  const drift=Math.sin(progress*Math.PI)*.017;
  const swing=/环绕|跟拍|转/.test(shot.camera)?1.5:.54;
  return {w,h,x:x+drift*scale*(tall?.42:1),y:y-scale*drift,scale,tall,square,
    angle:(motion-.54)*swing*(tall?-.85:1)+.04*Math.sin(tau*progress)+(shot.goal==="细节"?-.65:0),close,
    tilt:(shot.goal==="引入"?.41:shot.goal==="落版"?0:tall?.08:-.12)+.12*(motion-.5),motion};
}

export function stage(ctx,pose,shot,doc,sound,seconds,phase){
  const {w,h,x,y,scale,tall}=pose;
  const color=shot.color,brand=doc.brand;
  const urban=shot.goal==="建立",rhythm=shot.goal==="变化",final=shot.goal==="落版",crest=shot.goal==="主峰";
  ctx.fillStyle=grad(ctx,0,0,w*.65,h,"#050910","#0c1d30","#060d18");ctx.fillRect(0,0,w,h);
  if(urban)city(ctx,pose,seconds,shot.seed);
  if(rhythm)ctx.fillStyle=grad(ctx,0,0,w,h,"#132137","#462a41","#161830");
  if(rhythm)ctx.fillRect(0,0,w,h);
  if(final){
    ctx.fillStyle=grad(ctx,0,0,w,h,"#030813","#0e1a2e","#040914");ctx.fillRect(0,0,w,h);
    glow(ctx,x,y,scale*.78,brand+"68");
  }
  if(crest)glow(ctx,x,y,scale*1.22,"#5b43bf82");
  glow(ctx,x,y-scale*.2,scale*.85,color+"83");
  glow(ctx,x-scale*.14,y-scale*.25,scale*.58,brand+"43");
  glow(ctx,w*.03,h*.98,Math.min(w,h)*.72,color+"2a");
  ctx.save();
  ctx.translate(x,y);ctx.scale(scale,scale);
  ctx.rotate(-.48+.12*Math.sin(phase));
  // Elliptical light paths form a common visual cut between product views.
  for(let i=0;i<(urban||final||rhythm?0:crest?7:3);i++){
    const radius=.53+i*.073+.018*Math.sin(phase+i);
    ctx.lineWidth=.0012;
    ctx.strokeStyle=grad(ctx,-.6,0,.7,0,brand+"00",brand+"83",color+"22","#e6f5ff62",brand+"00");
    ctx.beginPath();ctx.ellipse(0,0,radius,radius*(tall?.72:.83),0,0,tau);ctx.stroke();
  }
  const a=seconds*.46+shot.seed;
  if(!final&&!urban)glow(ctx,Math.cos(a)*.6,Math.sin(a)*.48,.08,brand+"a0");
  ctx.restore();
  if(rhythm||crest)wave(ctx,pose,seconds,phase,sound,rhythm?"#ffb580":brand,crest);
  if(shot.goal==="引入"||shot.goal==="细节"){
    ctx.save();ctx.translate(x,y);ctx.rotate(-.74);
    const z=scale*(-.92+phase*1.95);
    ctx.fillStyle=grad(ctx,0,z-scale*.09,0,z+scale*.15,brand+"00",brand+"58","#c6eeff87",brand+"00");
    ctx.fillRect(-w,z-scale*.09,w*2,scale*.24);
    ctx.restore();
  }
  let state=shot.seed;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<(final?12:shot.particles);i++){
    const distance=random(),p=(random()+phase*(distance+.2)*.012)%1,q=(random()+phase*.021)%1;
    const dx=x+Math.cos(p*tau)*scale*(.42+q*.68),dy=y+Math.sin(p*tau)*scale*(.38+q*.55);
    const size=(.00075+.0015*distance+sound.air*.002)*scale;
    if(i%12===0)glow(ctx,dx,dy,size*(4+shot.depth*.09),brand+"33");
    else ellipse(ctx,dx,dy,size,size,random()>.5?"#def6ff91":brand+"59");
  }
  const ground=y+scale*.473;
  ctx.save();ctx.translate(x,ground);ctx.scale(1,.13);
  glow(ctx,0,0,.62*scale,color+"6e");
  glow(ctx,0,0,.38*scale,"#030915dc");
  ctx.restore();
}

function city(ctx,pose,seconds,seed){
  const {w,h,tall}=pose,unit=Math.min(w,h),base=h*(tall?.7:.93);
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  glow(ctx,w*.64,base-unit*.23,unit*.72,"#e58e6965");
  for(let layer=0;layer<3;layer++){
    const step=unit*(.047+.024*layer);
    const dx=seconds*step*(.15+layer*.3);
    for(let i=-5;i<w/step+10;i++){
      const x=i*step-dx;
      const height=(.11+random()*.42)*unit*(1.1-layer*.22);
      ctx.fillStyle=["#223653","#142238","#081527"][layer];ctx.fillRect(x,base-height,step*.98,height);
      ctx.fillRect(x+step*.45,base-height-step*.22,step*.051,step*.23);
      for(let row=1;row<height/(step*.32);row++){
        if(random()>.5)continue;
        ctx.fillStyle=random()>.48?"#c5e5ff76":"#ffb48268";
        ctx.fillRect(x+step*.14,base-height+row*step*.32,step*.34,unit*.003);
      }
    }
  }
  ctx.fillStyle=grad(ctx,0,0,w*.64,0,"#050e1bf0","#050e1b80","#050e1b00");ctx.fillRect(0,0,w,h);
  for(let k=0;k<12;k++){
    const x=w*((seconds*(.25+k*.05)+k*.119)%1),y=base-k*unit*.009;
    const color=k%3?"#62c4ff":"#ffc184";
    ctx.fillStyle=grad(ctx,x-unit*.52,y,x,y,color+"00",color+"b0");
    ctx.fillRect(x-unit*.52,y,unit*.52,Math.max(1,unit*.003));
  }
}

function wave(ctx,pose,time,phase,sound,color,crest){
  const {w,h,x,y,scale}=pose;
  const power=crest?.38+sound.bass*.68:Math.max(.08,1-phase*1.26);
  const bar=scale*.029,start=pose.tall?0:w*.43;
  for(let i=0;i<(w-start)/bar;i++){
    const dx=start+i*bar,v=(dx-x)/scale;
    const amp=.052+Math.abs(Math.sin(v*5+time*2)*Math.cos(v*17+time))*.49;
    const length=amp*power*scale*(.54+sound.level);
    rounded(ctx,dx,y-length*.5,bar*.28,length,bar*.14,color+"70");
  }
  for(let k=0;k<4;k++){
    const t=(time*.35+k/4)%1;
    ctx.strokeStyle=color;ctx.lineWidth=Math.max(1,h*.0015);ctx.globalAlpha=(1-t)*.45;
    ctx.beginPath();ctx.arc(x,y,scale*(.28+.58*t),0,tau);ctx.stroke();ctx.globalAlpha=1;
  }
}

function headphones(ctx,color,angle,tilt){
  ctx.rotate(tilt);
  const metal=grad(ctx,-.42,0,.42,.1,"#081220",color,"#b5e4ef","#48698b","#121e33",color);
  // Triple-layer headband, spring arms and separate cushions.
  for(const [width,paint,offset] of [[.097,"#060f20",.014],[.076,metal,0],[.057,"#15273d",0],[.035,"#0c1829",.006]]){
    ctx.beginPath();ctx.moveTo(-.385,.09);
    ctx.bezierCurveTo(-.515,-.62+offset,.49,-.64+offset,.385,.09);
    ctx.lineWidth=width;ctx.strokeStyle=paint;ctx.lineCap="round";ctx.stroke();
  }
  for(const side of angle<0?[1,-1]:[-1,1]){
    ctx.save();ctx.translate(side*.31+angle*.04,.186+.016*side);
    ctx.rotate(side*.235+.065*angle);ctx.scale(side*(1+angle*side*.185),1+angle*side*.06);
    rounded(ctx,.005,-.304,.062,.27,.028,grad(ctx,0,0,.07,0,"#162638","#d6f3ff",color,"#0b1526"));
    ellipse(ctx,-.061,.028,.154,.243,"#030d1a");
    ellipse(ctx,-.045,.021,.145,.225,grad(ctx,-.16,-.18,.04,.21,"#415775","#121e2e","#040c1a","#23374c"));
    ellipse(ctx,-.071,.02,.091,.166,"#050d16");
    ellipse(ctx,.026,.008,.148,.237,metal);
    const shell=grad(ctx,-.096,-.19,.188,.11,"#bad9ea",color,"#16283e","#0c1727",color);
    ellipse(ctx,.047,0,.151,.232,shell);
    ellipse(ctx,.066,-.003,.123,.202,"#0a1422");
    ellipse(ctx,.067,-.006,.118,.197,grad(ctx,-.07,-.16,.176,.13,color,"#1d3451","#0e1828",color));
    ctx.lineWidth=.0026;ctx.strokeStyle="#c6ecff90";ctx.beginPath();ctx.ellipse(.069,-.004,.105,.184,0,3.42,5.47);ctx.stroke();
    for(let k=-1;k<=1;k++)rounded(ctx,.064+k*.013,-.004-.028/(Math.abs(k)+1),.005,.056/(Math.abs(k)+1),.002,"#c8e5ec");
    ellipse(ctx,.057,.143,.005,.006,"#9ff4fa");ctx.restore();
  }
}

function object(ctx,shot,pose,doc,sound){
  const {color,subject}=shot;
  if(subject==="headphones")return headphones(ctx,color,pose.angle,pose.tilt);
  const surface=grad(ctx,-.26,-.17,.26,.1,"#0a1624",color,"#c4e9ee",color,"#12233b");
  ctx.rotate(pose.tilt*.72);
  if(subject==="bottle"){
    rounded(ctx,-.125,-.44,.25,.165,.025,surface);
    rounded(ctx,-.234,-.27,.468,.68,.073,surface);
    rounded(ctx,-.217,-.253,.434,.643,.071,grad(ctx,0,-.3,0,.42,"#12264077","#142230ed",color+"d0"));
    rounded(ctx,-.194,-.19,.388,.48,.012,"#f3eedf");
    ctx.textAlign="center";ctx.fillStyle="#132b40";ctx.font="600 .044px sans-serif";ctx.fillText(doc.brief.product.slice(0,9),0,.018,.34);
    rounded(ctx,-.046,.082,.092,.004,.002,color);
  }else if(subject==="device"){
    rounded(ctx,-.245,-.43,.49,.86,.056,surface);
    rounded(ctx,-.234,-.419,.468,.838,.048,"#08111f");
    rounded(ctx,-.216,-.395,.432,.79,.04,grad(ctx,-.13,-.34,.21,.41,"#122135",color,"#031428"));
    rounded(ctx,-.07,-.385,.14,.027,.014,"#071222");
    for(let i=0;i<16;i++){
      const h=.018+.125*(.52+.46*Math.sin(i*.7+pose.angle*8))*(1+sound.bass);
      rounded(ctx,-.165+i*.021,-h*.5,.012,h,.006,"#f0faff");
    }
  }else{
    ctx.rotate(pose.angle);
    for(let i=0;i<4;i++){
      ctx.rotate(.44);ctx.lineWidth=.039-i*.005;ctx.strokeStyle=surface;
      ctx.beginPath();ctx.ellipse(0,0,.405,.175+.09*Math.sin(pose.angle+i),0,0,tau);ctx.stroke();
    }
    glow(ctx,0,0,.125,doc.brand+"db");
  }
}

export function product(ctx,pose,shot,doc,sound){
  ctx.save();
  ctx.translate(pose.x,pose.y);ctx.scale(pose.scale,pose.scale);
  object(ctx,shot,pose,doc,sound);
  ctx.restore();
}

export function placeImage(ctx,pose,bitmap,shot){
  const {x,y,scale,tall}=pose;
  const factor=Math.min(scale*(tall?.98:1.12)/bitmap.width,scale*.93/bitmap.height);
  const width=bitmap.width*factor,height=bitmap.height*factor;
  ctx.save();
  ctx.translate(x,y);
  ctx.beginPath();ctx.roundRect(-width/2,-height/2,width,height,scale*.04);ctx.clip();
  ctx.drawImage(bitmap,-width/2,-height/2,width,height);
  ctx.fillStyle=shot.color+"12";ctx.fillRect(-width/2,-height/2,width,height);
  ctx.restore();
}

function wrap(ctx,text,limit,size,weight,count=2){
  let lines=[];
  for(let n=0;n<12;n++){
    ctx.font=weight+" "+size+"px 'Microsoft YaHei','PingFang SC',sans-serif";
    lines=[""];
    for(const char of Array.from(text)){
      const line=lines.at(-1);
      if(char==="\n"||line&&ctx.measureText(line+char).width>limit)lines.push(char==="\n"?"":char);
      else lines[lines.length-1]+=char;
    }
    if(lines.length<=count)break;
    size*=.925;
  }
  return {lines,size};
}

export function typography(ctx,pose,shot,doc,index,phase){
  const {w,h,square,tall}=pose,center=tall||square;
  const unit=Math.min(w,h),x=center?w*.48:w*.082;
  const titleY=tall?h*.196:square?h*.158:h*.454;
  const titleWidth=center?w*.75:w*.345;
  const alpha=.16+.84*ease(phase/.13);
  let overflow=false;
  ctx.save();
  ctx.textAlign=center?"center":"left";ctx.textBaseline="middle";
  ctx.shadowColor="#03101e99";ctx.shadowBlur=unit*.012;
  ctx.globalAlpha=.72+.28*alpha;
  const overline=shot.title===doc.brief.product?"":doc.brief.product.slice(0,24);
  const top=tall?h*.115:square?h*.052:h*.303;
  ctx.fillStyle=doc.brand;
  ctx.font="600 "+unit*(center?.029:.027)+"px sans-serif";
  if(!shot.sourceRange&&doc.brief.product){
    ctx.fillText(overline,x,top,titleWidth);
    ctx.fillRect(center?x-unit*.023:x,top+unit*.034,unit*.046,Math.max(1,unit*.0036));
  }
  ctx.globalAlpha=alpha;
  const title=wrap(ctx,shot.title,titleWidth,unit*(tall?.078:square?.064:.087),650);
  if(title.lines.length>2)overflow=true;
  ctx.fillStyle="#f2f7fb";
  title.lines.slice(0,2).forEach((line,i,rows)=>{
    ctx.fillText(line,x,titleY+(i-(rows.length-1)*.5)*title.size*1.22+unit*.032*(1-alpha),titleWidth);
  });
  if(shot.caption){
    const captionWidth=center?w*.76:w*.348;
    const sub=wrap(ctx,shot.caption,captionWidth,unit*(tall?.04:square?.033:.034),430);
    if(sub.lines.length>2)overflow=true;
    ctx.fillStyle="#d1e0ec";
    sub.lines.slice(0,2).forEach((line,i,rows)=>{
      const y=(tall?h*.767:square?h*.877:h*.62)+(i-(rows.length-1)*.5)*sub.size*1.37;
      ctx.fillText(line,x,y,captionWidth);
    });
  }
  // Quiet rhythm indicator, anchored independently from the bouncing subject.
  if(!center&&!shot.sourceRange&&shot.goal!=="落版"){
    ctx.globalAlpha=.68;
    const step=Math.min(.037,.56/doc.order.length);
    for(let i=0;i<doc.order.length;i++){
      rounded(ctx,x+i*unit*step,h*.78,unit*step*.73,Math.max(1,unit*.003),unit*.001,i===index?doc.brand:"#6686a9");
    }
  }
  ctx.restore();
  return {overflow};
}
