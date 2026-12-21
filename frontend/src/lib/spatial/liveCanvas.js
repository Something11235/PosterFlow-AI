import {createArt,renderGame} from './art.js';
import {createRun} from './play.js';

function drawShape(ctx,part,progress,age) {
  const [w,h]=part.scale;
  ctx.save();
  ctx.translate(...part.position);
  ctx.scale(progress,progress);
  ctx.beginPath();
  if(part.kind==='circle')ctx.ellipse(0,0,w/2,h/2,0,0,2*Math.PI);
  else if(part.kind==='triangle') {
    ctx.moveTo(0,-h/2);ctx.lineTo(w/2,h/2);ctx.lineTo(-w/2,h/2);ctx.closePath();
  } else ctx.roundRect(-w/2,-h/2,w,h,part.kind==='line'?Math.min(w,h)/2:Math.min(w/8,h/8,6));
  ctx.fillStyle=part.color;
  ctx.fill();
  const light=ctx.createLinearGradient(0,-h/2,0,h/2);
  light.addColorStop(0,'#ffffff24');light.addColorStop(.3,'#ffffff00');light.addColorStop(1,'#050e311f');
  ctx.fillStyle=light;
  ctx.fill();
  ctx.strokeStyle='#ffffff38';
  ctx.lineWidth=1;
  ctx.stroke();
  ctx.restore();
  if(age<1000){
    ctx.save();
    ctx.translate(...part.position);
    ctx.globalAlpha=1-age/1000;
    ctx.lineWidth=1.5;
    ctx.strokeStyle='#bfe8ff';
    ctx.setLineDash([5,5]);
    ctx.strokeRect(-w/2-5,-h/2-5,w+10,h+10);
    ctx.restore();
  }
}

// Front elevation when no WebGL context is available. Keep real dimensions,
// depth order and positions, without having to run the original scene.
function elevation(parts) {
  const left=Math.min(...parts.map(p=>p.position[0]-p.scale[0]/2));
  const right=Math.max(...parts.map(p=>p.position[0]+p.scale[0]/2));
  const top=Math.max(...parts.map(p=>p.position[1]+p.scale[1]/2));
  const bottom=Math.min(...parts.map(p=>p.position[1]-p.scale[1]/2));
  const unit=Math.min(800/(right-left),440/(top-bottom));
  return parts.map(({kind,color,position:[x,y,z],scale:[w,h]})=>({
    kind:['sphere','torus','planet','cloud'].includes(kind)?'circle':['cone','pyramid','pine'].includes(kind)?'triangle':'rect',
    position:[480+(x-(left+right)/2)*unit,270-(y-(top+bottom)/2)*unit],scale:[w*unit,h*unit],color,z,
  }));
}

export function createLiveCanvas(canvas,is3d) {
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('Canvas unavailable');
  let board,art,run,marks=[],rows=0,changed=0;
  function update(data,now) {
    const prev=board;
    board=data.board;
    if(board) {
      rows=prev?.map.length||0;
      changed=now;
      art=createArt(board);
      run=createRun(board);
      return;
    }
    const shapes=is3d?elevation(data.parts):data.parts;
    let added=0;
    marks=shapes.map((shape,i)=>{
      const id=JSON.stringify({...data.parts[i],name:''});
      const born=marks[i]?.id===id?marks[i].born:now+Math.min(added++*70,700);
      return {id,born,shape};
    });
  }
  function draw(now,still) {
    const w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);
    if(board) {
      const t=still?1:Math.min(1,(now-changed)/420);
      const edge=(rows+(board.map.length-rows)*(1-(1-t)**3))*h/12;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0,0,w,edge);
      ctx.clip();
      renderGame(canvas,board,art,run);
      ctx.restore();
      return t<1;
    }
    ctx.save();
    const factor=Math.min(w/960,h/540);
    ctx.translate((w-960*factor)/2,(h-540*factor)/2);
    ctx.scale(factor,factor);
    let changing=false;
    const ordered=is3d?[...marks].sort((a,b)=>a.shape.z-b.shape.z):marks;
    for(const {shape,born} of ordered){
      const age=still?1000:now-born;
      if(age<1000)changing=true;
      if(age<0)continue;
      drawShape(ctx,shape,1-(1-Math.min(1,age/420))**3,age);
    }
    ctx.restore();
    return changing;
  }
  return {update,draw,resize(w,h){canvas.width=w;canvas.height=h;},dispose(){canvas.width=0;canvas.height=0;}};
}
