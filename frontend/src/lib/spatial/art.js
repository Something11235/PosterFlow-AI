// Game art is drawn locally. The same canvas atlas is used by the editor,
// the standalone player and the editable Godot project.
const skies = {
  aurora: ['#111e56','#44539d','#73c7d9','#ffbf88','#7774b1','#3b4983','#19274b','#66ebce','#3686a3'],
  lilac: ['#140c40','#462775','#bc64b8','#fea8ad','#85438c','#542877','#241343','#eca1fc','#9a66da'],
  lagoon: ['#11799c','#35b6cb','#93ebdc','#ffe6a6','#4699a3','#216f87','#103859','#e7fa89','#54b38a'],
  ember: ['#482254','#b04971','#ff9673','#ffe4a7','#ae5466','#663558','#301e48','#ffe892','#e67245'],
};

function surface(width,height) {
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  return canvas;
}
function wash(ctx,top,bottom,colors) {
  const g=ctx.createLinearGradient(0,top,0,bottom);
  colors.forEach((s,i)=>g.addColorStop(i/(colors.length-1),s));
  return g;
}
function poly(c,color,pts) {
  c.fillStyle=color;c.beginPath();
  for(let i=0;i<pts.length;i+=2) c.lineTo(pts[i],pts[i+1]);
  c.closePath();c.fill();
}
function spot(c,color,x,y,rx,ry=rx) {
  c.fillStyle=color;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill();
}
function box(c,col,x,y,w,h,r=0) {
  c.fillStyle=col;
  if(!r){c.fillRect(x,y,w,h);return;}
  c.beginPath();c.roundRect(x,y,w,h,r);c.fill();
}
function light(c,x,y,r,color) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
  spot(c,g,x,y,r);
}
function fourStar(c,color,x,y,s) {
  poly(c,color,[x,y-s,x+s*.18,y-s*.19,x+s*.74,y,x+s*.18,y+s*.19,x,y+s,x-s*.18,y+s*.19,x-s*.74,y,x-s*.18,y-s*.19]);
}
function pine(c,x,y,size,color) {
  const k=size*.19;
  box(c,color,x-k*.12,y-size,k*.24,size);
  for(let j=0;j<4;j++) {
    const half=k*(.4+j*.22),top=y-size*(1.04-j*.16),low=top+size*(.27+j*.064);
    poly(c,color,[x,top,x+half*.52,top+(low-top)*.66,x+half,low,x,low-size*.065,x-half,low,x-half*.5,top+(low-top)*.64]);
  }
}
function landscape(theme,mode) {
  const canvas=surface(1200,720),c=canvas.getContext('2d');
  const [sky,mid,haze,peach,ridge,cliff,deep,grass]=skies[theme];
  box(c,wash(c,0,700,[sky,mid,haze,peach,cliff]),0,0,1200,720);
  let seed=4719;
  const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
  // High, translucent ribbons of light. A seeded sketch keeps shared maps identical.
  for(let j=0;j<4;j++){
    c.beginPath();c.moveTo(-10,0);
    for(let x=-10;x<1230;x+=15) {
      const y=110+j*29+Math.sin(x/166+j*.18)*57-x*.105+Math.sin(x/233)*30;
      c.lineTo(x,y);
    }
    c.lineTo(1210,-10);
    c.fillStyle=wash(c,0,257,[grass+'00',grass+'20',grass+'75']);c.fill();
  }
  for(let i=0;i<195;i++) {
    const x=rnd()*1200,y=rnd()*385;
    const color=rnd()<.25?'#fff8c7e6':'#cbeeffa6';
    if(i%11===0) fourStar(c,color,x,y,2+rnd()*5);
    else spot(c,color,x,y,rnd()*1.3);
  }
  const sunX=mode==='breaker'?600:354,sunY=mode==='breaker'?456:195;
  light(c,sunX,sunY,254,'#ffe5b786');
  light(c,sunX,sunY,133,'#ffdb9684');
  spot(c,wash(c,sunY-80,sunY+85,['#fffde1','#ffebb0','#ffb69a']),sunX,sunY,76);
  if(theme==='lilac' || mode==='breaker') {
    c.save();c.translate(sunX,sunY);c.rotate(-.34);
    c.strokeStyle='#fff6d699';c.lineWidth=10;
    c.beginPath();c.ellipse(0,0,128,24,0,0,Math.PI);c.stroke();
    c.restore();
  }
  for(let i=0;i<24;i++){
    const x=rnd()*1410-120,y=rnd()*215+148,s=rnd()*80+40;
    const color=i%3===0?'#ffe3d08a':'#fff5df57';
    spot(c,color,x,y,s,1.7+rnd()*3);
    spot(c,color,x-s*.4,y+6,s*.56,1.2);
  }
  // Backlit peaks, forests and a near silhouette framing the playable plane.
  for(let i=0;i<4;i++){
    const level=330+i*106, color=[ridge,cliff,deep,deep][i];
    const height=x=>level-54*Math.sin(x*.012+i*1.33)-23*Math.sin(x*.022+i*.72)
      -Math.pow(Math.abs(600-x)/600,2)*(85+i*25)-24*Math.cos(x*.003);
    const pts=[-20,720];
    for(let x=-20;x<=1250;x+=20)pts.push(x,height(x)+rnd()*13);
    pts.push(1250,720);
    c.globalAlpha=[.48,.65,.78,1][i];
    poly(c,wash(c,level-146,level+136,[color,color,i===3?sky:mid]),pts);
    for(let n=0;n<155;n++){
      const x=rnd()*1220-10,y=height(x)+16;
      const size=(11+Math.pow(rnd(),2)*43)*(i*.38+.39);
      pine(c,x,y,size,color);
    }
    c.globalAlpha=1;
    if(i<3) box(c,wash(c,level-23,level+110,[haze+'00',haze+'55']),0,level-23,1200,134);
  }
  for(const x of [0,35,91,1116,1172,1200])pine(c,x,704,150+rnd()*207,deep);
  for(let i=0;i<37;i++){
    const x=rnd()*1200,y=390+rnd()*310;
    light(c,x,y,10,grass+'77');spot(c,'#fffad4',x,y,rnd()*1.55);
  }
  box(c,wash(c,460,720,[deep+'00',deep+'b5']),0,460,1200,260);
  if(mode!=='platform')box(c,'#080c3266',0,0,1200,720);
  return canvas;
}

function terrain(c,palette,mask,maze) {
  const [,,, ,stone,main,dark,mint,green]=palette;
  const up=mask&1,left=mask&2,down=mask&4,right=mask&8;
  if(maze) {
    const x=left?0:2,y=up?0:2,w=60-x-(right?0:2),h=60-y-(down?0:2);
    box(c,dark,x,y,w,h,3);
    box(c,wash(c,0,59,[main,stone]),x,y,w,h-(down?0:6),3);
    if(!up)box(c,mint,x,2,w,4,2);
    if(!left)box(c,green,2,y,4,h-(down?0:6),2);
    if(!right)box(c,'#130d413d',54,y,4,h,2);
    if(!down)box(c,'#110b3555',x,50,w,4,2);
    spot(c,'#fff2',29,27,3.5);
    return;
  }
  box(c,wash(c,0,60,[main,dark]),0,up?0:4,60,down?60:47);
  if(!down) {
    poly(c,dark,[0,42,60,42,60,50,42,54,35,60,24,53,7,56,0,50]);
    poly(c,main,[7,25,20,28,24,52,8,54]);
  }
  poly(c,stone+'66',[0,24,24,10,38,18,12,39]);
  poly(c,dark+'a1',[60,19,36,27,31,48,53,43]);
  poly(c,stone+'88',[32,32,42,28,40,32,34,35]);
  if(!up) {
    box(c,green,0,4,60,9);
    poly(c,green,[0,7,60,7,60,14,52,14,46,19,41,13,34,15,24,28,20,12,12,16,9,22,0,12]);
    box(c,mint,0,1,60,6);
    poly(c,mint,[0,4,12,0,23,2,36,0,48,2,60,0,60,6,36,6,29,12,24,6,6,9]);
    box(c,'#ffffe8aa',4,2,17,2,1);box(c,'#ffffe8aa',31,2,25,2,1);
  }
  if(!left)poly(c,stone+'75',[0,13,6,16,4,36,0,42]);
  if(!right)poly(c,dark+'96',[60,14,57,18,53,39,60,48]);
}

// A 6 × 6 atlas. Terrain ids 0..15 encode the four adjoining solids,
// so a painted tile and a tile loaded by Godot have identical edges.
function character(c,hero,step) {
  const ink='#21193a',cream='#fff4dc',orange='#ff8834',aqua='#63fce9';
  const coat=hero==='fox'?orange:hero==='robot'?'#71bacf':cream;
  spot(c,'#09142f5e',29,55,18,4);
  c.save();c.translate(0,step?-2:0);
  if(hero==='fox') {
    poly(c,ink,[22,51,5,49,0,39,0,23,12,29,22,42]);
    poly(c,orange,[24,48,7,47,2,38,2,27,11,32,21,43]);
    poly(c,cream,[2,26,11,31,8,38,6,35,3,37]);
  }
  box(c,ink,step?16:20,44,12,10,5);
  box(c,ink,step?36:32,44,12,10,5);
  box(c,ink,17,27,28,24,11);
  box(c,coat,19,29,24,19,10);
  spot(c,cream,33,43,6,5);
  if(hero==='robot') {
    box(c,ink,29,4,4,13);spot(c,'#ffbb50',31,7,5);
    box(c,ink,10,12,46,26,9);box(c,'#e0f9ff',12,14,42,22,8);
    box(c,'#28335a',17,17,34,15,6);
    box(c,aqua,25,21,4,7,2);box(c,aqua,40,21,4,7,2);
  } else {
    const rabbit=hero==='bunny';
    if(rabbit){
      for(const x of [17,34]){
        box(c,ink,x,0,12,27,6);box(c,cream,x+2,1,8,26,4);
        box(c,'#ff9c9e',x+4,4,4,15,2);
      }
    } else {
      poly(c,ink,[13,28,11,4,31,14,51,4,52,27]);
      poly(c,orange,[15,26,14,8,30,17,49,8,49,26]);
      poly(c,'#ad3837',[18,22,16,11,25,17]);poly(c,'#ad3837',[39,18,47,11,46,21]);
    }
    spot(c,ink,32,25,22,15);spot(c,coat,32,25,20,13);
    spot(c,cream,26,31,11,6);spot(c,cream,42,31,9,6);
    for (const x of [26,44]){
      spot(c,ink,x,24,2.35,3.6);spot(c,'#fff',x+.6,22.4,.85);
      spot(c,'#ff9b86',x-2,29,3.6,1.5);
    }
    spot(c,ink,36,29,2.5,1.8);
  }
  poly(c,'#cc3b44',[22,37,6,31,8,37,3,41,21,43]);
  box(c,'#ee4050',17,36,29,6,3);
  box(c,'#ffdf70',23,36,6,6,2);
  c.restore();
}

function atlasFor(game) {
  const canvas=surface(360,360),c=canvas.getContext('2d');
  const palette=skies[game.theme],accent=game.accent;
  for(let id=0;id<33;id++){
    c.save();c.translate(id%6*60,Math.floor(id/6)*60);
    c.beginPath();c.rect(0,0,60,60);c.clip();
    if(id<16)terrain(c,palette,id,game.mode==='maze');
    else if(id===16) {
      light(c,30,30,30,accent+'9c');
      poly(c,'#fff6cd',[30,8,46,27,30,52,14,27]);
      poly(c,accent,[30,11,43,27,30,49,17,27]);
      poly(c,'#ffffffad',[30,11,30,37,17,27]);
      poly(c,'#ae441256',[17,27,43,27,30,49]);
      poly(c,'#fffdd6',[30,18,34,27,30,35,26,27]);
      fourStar(c,'#fff9c9',41,16,6);
    } else if(id===17) {
      for(const x of [0,20,40]) {
        poly(c,'#371c4d',[x,59,x+10,17,x+20,59]);
        poly(c,'#ff436c',[x+2,55,x+10,21,x+18,55]);
        poly(c,'#ffc2bf',[x+2,55,x+10,21,x+10,46]);
      }
      box(c,'#ba2f61',0,55,60,5);
    } else if(id===18 || id===19) {
      const tone=id===18?'#8792c8':'#92ffe7';
      light(c,30,30,30,tone+'a0');
      box(c,'#21254b',6,1,48,59,22);box(c,tone,9,3,42,59,21);
      box(c,id===18?'#23234e':'#2285a4',14,9,32,51,16);
      box(c,tone,5,54,50,6,2);
      if(id===18) {
        box(c,tone,23,24,14,15,6);box(c,'#23234e',26,27,8,12,4);
        box(c,tone,20,31,20,14,3);spot(c,'#23234e',30,37,2);
      } else fourStar(c,'#ffffd9',30,32,16);
    } else if(id<=23) {
      const color=[accent,'#71fadc','#f477a1','#909bff'][id-20];
      box(c,'#161932',1,2,58,57,11);
      box(c,color,3,3,54,52,9);
      box(c,'#25074532',3,12,54,43,9);
      box(c,color,5,6,50,41,8);
      box(c,'#ffffff94',10,8,32,4,2);
      poly(c,'#fff3',[7,44,26,9,45,9,25,44]);
      spot(c,'#2518502e',30,28,8);
      fourStar(c,'#fffa',30,28,7.5);
    } else if(id===24) {
      light(c,30,30,30,accent+'c4');spot(c,accent,30,30,12);spot(c,'#fffbea',29,28,9);
    } else if(id===25) {
      box(c,'#111934',0,4,60,21,7);
      box(c,accent,1,6,58,15,6);
      box(c,'#ffffffba',4,7,52,5,2);
    } else if(id<32) character(c,['fox','robot','bunny'][Math.floor((id-26)/2)],id%2);
    else {
      // Spawn marker for the editor.
      box(c,'#efffff',11,2,4,57,2);poly(c,accent,[14,4,54,17,14,29]);
    }
    c.restore();
  }
  return canvas;
}
function stamp(c,atlas,id,x,y,w=60,h=60) {
  c.drawImage(atlas,id%6*60,Math.floor(id/6)*60,60,60,x,y,w,h);
}
function tiles(c,atlas,grid) {
  grid.forEach((ch,i)=>{
    const x=i%20,y=Math.floor(i/20);
    if(ch==='#') {
      const mask=Number(grid[i-20]==='#')+(x && grid[i-1]==='#'?2:0)
        +(grid[i+20]==='#'?4:0)+(x<19 && grid[i+1]==='#'?8:0);
      stamp(c,atlas,mask,x*60,y*60);
    } else if(ch==='^')stamp(c,atlas,17,x*60,y*60);
  });
}
export function createArt(game) {
  const sky=landscape(game.theme,game.mode),atlas=atlasFor(game);
  const board=surface(1200,720),c=board.getContext('2d');
  c.drawImage(sky,0,0);tiles(c,atlas,game.map.join('').split(''));
  return {sky,atlas,board};
}
export function renderGame(canvas,game,art,run,edit=false,hover=null) {
  const c=canvas.getContext('2d');
  const {atlas,board}=art;
  c.save();
  c.scale(canvas.width/1200,canvas.height/720);
  if(edit){
    c.drawImage(art.sky,0,0);
    tiles(c,atlas,run.map);
  }else c.drawImage(board,0,0);
  const t=run.clock;
  const actor={fox:26,robot:28,bunny:30}[game.hero];
  for(let i=0;i<240;i++){
    const ch=run.map[i],x=i%20*60,y=Math.floor(i/20)*60;
    if(ch==='*')stamp(c,atlas,16,x,y+4*Math.sin(t*3+i));
    if(ch==='E')stamp(c,atlas,run.got>=run.count?19:18,x,y);
    if(ch>='1' && ch<='4')stamp(c,atlas,19+Number(ch),x,y);
  }
  if(game.mode==='breaker'){
    stamp(c,atlas,25,run.paddle*60-102,632,204,60);
    if(!edit){
      stamp(c,atlas,actor,run.paddle*60-27,653,54,54);
      stamp(c,atlas,24,run.bx*60-30,run.by*60-30);
    }
  } else if(run.map.includes('P')) {
    c.save();
    if(run.blink && Math.floor(t*12)%2)c.globalAlpha=.4;
    c.translate(run.x*60,run.y*60);
    c.scale(run.dir,1);
    const moving=Math.abs(run.dx)>.05 || Math.abs(run.dy)>.05;
    stamp(c,atlas,actor+Number(moving && Math.floor(t*9)%2),-30,-30);
    c.restore();
  }
  for(const p of run.particles){
    c.globalAlpha=p.life/.44;
    fourStar(c,p.color,p.x*60,p.y*60,3+p.life*12);
  }
  c.globalAlpha=1;
  if(edit) {
    if(game.mode==='breaker')box(c,'#05112465',0,480,1200,240);
    c.strokeStyle='#d1f2ff66';c.lineWidth=1.3;
    for(let i=0;i<240;i++) c.strokeRect(i%20*60,Math.floor(i/20)*60,60,60);
    if(hover!=null) {
      const x=hover%20*60,y=Math.floor(hover/20)*60;
      box(c,'#edfaff42',x,y,60,60);
      c.strokeStyle='#fff';c.lineWidth=3;c.strokeRect(x+1.5,y+1.5,57,57);
    }
  }
  c.restore();
}
