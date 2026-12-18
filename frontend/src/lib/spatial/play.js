// Tile-space simulation, shared by the workspace and the offline HTML export.
// A project contains data only. Input and rendering live outside the physics loop.
export function createRun(game) {
  const map=game.map.join('').split('');
  const breaker=game.mode==='breaker';
  const count=map.filter(c=>breaker?c!=='.':c==='*').length;
  const start=Math.max(0,map.indexOf('P'));
  const x=start%20+0.5,y=Math.floor(start/20)+0.5;
  return {map,startX:x,startY:y,x,y,dx:0,dy:0,dir:1,jumps:0,grounded:false,
    paddle:10,bx:10,by:10.32,vx:0,vy:0,lives:game.lives,remaining:game.seconds,got:0,count,phase:'ready',
    clock:0,elapsed:0,blink:0,event:'',feedback:0,particles:[]};
}

function burst(run,x,y,color) {
  for(let i=0;i<13;i++){
    const a=i*2.4, speed=1.2+(i%4)*0.57;
    run.particles.push({x,y,dx:Math.cos(a)*speed,dy:Math.sin(a)*speed-1.4,life:0.44,color});
  }
}

function loseLife(r) {
  r.event='ouch';
  r.lives-=1;
  if (r.lives<=0) {r.phase='lost';return;}
  r.x=r.startX;r.y=r.startY;r.dx=0;r.dy=0;r.jumps=0;r.grounded=false;r.blink=1.15;
  r.bx=r.paddle;r.by=10.32;r.vx=0;r.vy=0;
}

function breakout(r,game,dt,keys) {
  const speed=8.8*game.speed;
  const clamp=x=>Math.max(1.7,Math.min(18.3,x));
  r.paddle=clamp(keys.pointer??r.paddle+keys.x*14*dt);
  if(!r.vy){
    r.bx=r.paddle;
    if(!keys.action)return;
    r.event='launch';
    r.vx=speed*0.44;r.vy=-speed*Math.sqrt(1-0.44**2);
  }
  const prevX=r.bx;
  r.bx+=r.vx*dt;
  r.by+=r.vy*dt;
  if(r.bx<0.2 || r.bx>19.8){
    r.bx=Math.max(0.2,Math.min(19.8,r.bx));r.vx*=-1;r.event='bounce';
  }
  if(r.by<0.2){r.by=0.2;r.vy=Math.abs(r.vy);r.event='bounce';}
  if(r.vy>0 && r.by>=10.45 && r.by<10.85 && Math.abs(r.bx-r.paddle)<1.85) {
    r.by=10.44;
    // Give a centered hit a small horizontal component, avoiding a vertical loop.
    const raw=(r.bx-r.paddle)*0.59;
    const angle=Math.abs(raw)<.06 ? Math.sign(r.vx||1)*.06 : raw;
    r.vx=speed*Math.sin(angle);r.vy=-speed*Math.cos(angle);r.event='bounce';
  }
  if(r.by>12.25){loseLife(r);return;}
  for(let y=Math.max(0,Math.floor(r.by-0.2));y<=Math.min(7,Math.floor(r.by+0.2));y++) {
    for(let x=Math.max(0,Math.floor(r.bx-0.2));x<=Math.min(19,Math.floor(r.bx+0.2));x++) {
      const index=y*20+x;
      if(r.map[index]==='.')continue;
      r.map[index]='.';r.got++;r.event='coin';
      burst(r,x+0.5,y+0.5,game.accent);
      if(prevX+0.2<=x || prevX-0.2>=x+1) r.vx*=-1;
      else r.vy*=-1;
      if(r.got===r.count) r.phase='won';
      return;
    }
  }
}

function walk(r,game,dt,keys) {
  const maze=game.mode==='maze';
  const w=0.295,h=0.395;
  const speed=5.45*game.speed;
  const move=keys.x;
  if (move) r.dir=Math.sign(move);
  r.dx=move*speed;
  if (maze) {
    r.dy=keys.y*speed;
    if (move && keys.y){r.dx*=Math.SQRT1_2;r.dy*=Math.SQRT1_2;}
  } else {
    // Scale time for all platform physics together to keep jumps reachable
    // when the author changes difficulty.
    const scaled=dt*game.speed;
    if(keys.action && r.jumps<2) {
      r.dy=-12.6;r.jumps++;r.grounded=false;r.event='jump';
    }
    r.dy=Math.min(17,r.dy+32*scaled);
  }
  // Resolve each axis independently. Only adjacent cells can be reached per tick.
  const floor=maze?12-h:15;
  for(const horizontal of [true,false]){
    const v=horizontal?r.dx:r.dy;
    if(horizontal) r.x=Math.max(w,Math.min(20-w,r.x+v*dt));
    else {
      r.y=Math.max(h,Math.min(floor,r.y+v*dt*(maze?1:game.speed)));
      if (r.y===h)r.dy=Math.max(r.dy,0);
      r.grounded=false;
    }
    for(let j=Math.floor(r.y-h+1e-7); j<=Math.floor(r.y+h-1e-7); j++) {
      for(let i=Math.floor(r.x-w+1e-7);i<=Math.floor(r.x+w-1e-7);i++) {
        if(r.map[j*20+i]!=='#')continue;
        if(horizontal) {r.x=v>0?i-w:i+1+w;r.dx=0;}
        else {
          if(v>0){r.y=j-h;r.grounded=true;r.jumps=0;}
          else r.y=j+1+h;
          r.dy=0;
        }
      }
    }
  }
  if (r.y>12.5) {loseLife(r);return;}
  for(let j=Math.max(0,Math.floor(r.y-0.39));j<=Math.min(11,Math.floor(r.y+0.39));j++){
    for(let i=Math.max(0,Math.floor(r.x-0.31));i<=Math.min(19,Math.floor(r.x+0.31));i++) {
      const k=j*20+i,c=r.map[k];
      const xx=Math.abs(r.x-i-0.5), yy=Math.abs(r.y-j-0.5);
      if(c==='^' && !r.blink && xx<0.56 && r.y>j+0.10){loseLife(r);return;}
      if(c==='*' && xx<0.58 && yy<0.71) {
        r.map[k]='.';r.got++;r.event='coin';
        burst(r,i+0.5,j+0.5,game.accent);
      }
      if(c==='E' && xx<0.52 && yy<0.68){
        if(r.got>=r.count)r.phase='won';
        else r.feedback=1.4;
      }
    }
  }
}

export function advanceRun(run,game,seconds,keys) {
  if(run.phase!=='playing') return '';
  run.event='';
  let delta=Math.min(0.08,seconds);
  while(delta>1e-7 && run.phase==='playing') {
    const dt=Math.min(delta,1/120);
    delta-=dt;
    run.clock+=dt;
    run.elapsed+=dt;
    run.remaining=Math.max(0,game.seconds-run.elapsed);
    run.blink=Math.max(0,run.blink-dt);
    run.feedback=Math.max(0,run.feedback-dt);
    if(run.remaining<=0){run.phase='lost';break;}
    if(game.mode==='breaker')breakout(run,game,dt,keys);
    else walk(run,game,dt,keys);
    keys.action=false;
    for(const p of run.particles) {
      p.x+=p.dx*dt;p.y+=p.dy*dt;p.dy+=8*dt;p.life-=dt;
    }
    if(run.particles.length)run.particles=run.particles.filter(p=>p.life>0);
  }
  return run.phase==='playing'?run.event:run.phase;
}
