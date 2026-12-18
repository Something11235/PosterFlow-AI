// A small, deterministic mono synth shared by the browser, HTML and Godot.
// Pitches are MIDI note numbers. The project carries no executable audio code.
export const GAME_SAMPLE_RATE=22050;

const tunes={
  arcade:    [72,76,79,0, 76,0,74,72, 69,72,76,0, 79,76,72,0,
              69,0,72,77, 76,72,69,0, 67,71,74,79, 0,74,71,0],
  dream:     [76,0,0,74, 72,0,67,0, 69,0,72,0, 76,0,0,0,
              77,0,76,72, 69,0,0,0, 67,0,71,0, 74,0,0,0],
  adventure: [67,72,0,74, 76,0,79,76, 81,0,79,76, 72,0,0,0,
              69,72,0,76, 77,0,76,72, 74,0,71,0, 67,0,0,0],
  pulse:     [69,0,69,72, 0,76,69,0, 65,0,69,0, 72,0,76,0,
              67,0,72,0, 76,0,72,79, 74,0,71,0, 67,74,0,71],
};

// Older v1 projects and prompts without a score get a mode-specific arrangement.
export function gameAudio(game) {
  if(game.audio) return game.audio;
  if(game.mode==='maze') return {style:'dream',bpm:86,effects:'soft'};
  if(game.mode==='breaker') return {style:'pulse',bpm:142,effects:'retro'};
  return {style:'arcade',bpm:124,effects:'retro'};
}

// Periodic tables keep rendering quick even on mobile. Each instrument is a
// weighted series of harmonics rather than a hard-edged square wave.
function instrument(partials) {
  const table=new Float32Array(2048);
  for(let i=0;i<table.length;i++){
    for(let j=0;j<partials.length;j++)table[i]+=partials[j]*Math.sin((j+1)*i*Math.PI/1024);
  }
  return table;
}

function scoreLoop({style,bpm,melody}) {
  const notes=melody || tunes[style];
  const pulse=style==='pulse',soft=style==='dream',folk=style==='adventure';
  const step=GAME_SAMPLE_RATE*30/bpm;
  const track=new Float32Array(Math.round(64*step));
  const lead=instrument(soft?[.83,.14,0,.03]:folk?[.82,.12,.06]:pulse?[.59,.25,.11,.05]:[.77,0,.16,0,.07]);
  const pluck=instrument([.78,.19,.03]);
  const bass=instrument([.84,.12,.04]);
  function note(at,pitch,span,volume,wave,attack=.009) {
    const start=Math.round(at*step);
    const n=Math.min(track.length-start,Math.round(span*step));
    const rate=440*2**((pitch-69)/12)*wave.length/GAME_SAMPLE_RATE;
    const rise=attack*GAME_SAMPLE_RATE;
    for(let i=0;i<n;i++){
      const release=1-i/n;
      const gain=volume*Math.min(1,i/rise)*release*release;
      track[start+i]+=gain*wave[(i*rate)&2047];
    }
  }
  // Score each bar against a small set of chords. Strong beats and the
  // style's preferred progression have more weight than passing notes.
  const chords=[[48,52,55],[45,48,52],[41,45,48],[43,47,50],[38,41,45],[40,43,47]];
  const order=pulse?[1,2,0,3,1,2,4,3]:[0,1,2,3,0,5,4,3];
  for(let bar=0;bar<8;bar++) {
    const t=bar*8;
    let best=-1,chord;
    for(const [j,c] of chords.entries()) {
      let weight=j===order[bar]?3:0;
      for(let k=0;k<8;k++) {
        const key=notes[(t+k)%notes.length];
        if(key && c.some(n=>(key-n)%12===0)) weight+=k%2?1:2;
      }
      if(weight>best){best=weight;chord=c;}
    }
    const [root,third,fifth]=chord;
    for(const pitch of chord)note(t,pitch+12,8,.042,pluck,.07);
    for(let k=0;k<8;k++){
      const key=notes[(t+k)%notes.length];
      if(key)note(t+k,key,soft?3.8:folk?2.1:1.42,k%2 ? 0.122:.16,lead,soft ? 0.024:.007);
      if(k%2===0 || pulse)note(t+k,k===4?fifth:root,pulse?1.18:2.5,soft ? 0.095:.14,bass);
      if((k%2===1 && !soft) || (soft && k%4===2)) {
        const arp=[root,third,fifth,third][(k>>1)];
        note(t+k,arp+(bar<4?12:24),soft?3:1.3,bar<4 ? 0.054:.072,pluck);
      }
      if(soft)continue;
      // A pitched kick and a short deterministic noise burst on the offbeats.
      const start=Math.round((t+k)*step);
      if(k%(pulse?2:4)===0){
        for(let i=0;i<2600;i++){
          const u=i/GAME_SAMPLE_RATE;
          track[start+i]+=(folk ? 0.075:.13)*Math.sin(2*Math.PI*(58*u+2*(1-Math.exp(-50*u))))*(1-i/2600)**3;
        }
      } else if(!folk || k===2 || k===6){
        const length=k%4===2?1350:600;
        let seed=123+bar*8+k;
        for(let i=0;i<length;i++){
          seed=(seed*16807)%2147483647;
          track[start+i]+=(seed/1073741824-1)*(length===600 ? 0.017:.046)*(1-i/length)**3;
        }
      }
    }
  }
  // One quiet echo and a short release at the seam for a click-free loop.
  const delay=Math.round(1.5*step);
  for(let i=track.length-1;i>=0;i--){
    const mixed=track[i]+(i>=delay?track[i-delay]*(soft ? 0.29:.12):0);
    track[i]=mixed*Math.min(1,(track.length-i)/400);
  }
  return track;
}

// Each cue is a list of [start time, duration, initial Hz, final Hz].
const cues={
  jump:[[0,.14,310,770]],
  launch:[[0,.17,180,560],[.11,.1,560,960]],
  coin:[[0,.08,784,784],[.074,.21,1175,1175]],
  bounce:[[0,.088,420,215]],
  ouch:[[0,.22,247,96],[.08,.19,155,72]],
  won:[523,659,784,1047,1319].map((hz,i)=>[i*.105,i===4 ? 0.48:.17,hz,hz]),
  lost:[392,330,294,196].map((hz,i)=>[i*.15,i===3 ? 0.48:.19,hz,hz*.84]),
};

function soundCue(parts,soft) {
  const end=Math.max(...parts.map(([at,len])=>at+len));
  const samples=new Float32Array(Math.ceil(end*GAME_SAMPLE_RATE));
  for(const [at,len,from,to] of parts){
    const start=Math.round(at*GAME_SAMPLE_RATE);
    const n=Math.floor(len*GAME_SAMPLE_RATE);
    let phase=0;
    for(let i=0;i<n;i++){
      const t=i/n;
      phase+=(from+(to-from)*t)*Math.PI*2/GAME_SAMPLE_RATE*(soft ? 0.75:1);
      const tone=Math.sin(phase)+(soft ? 0.1*Math.sin(phase*2):.26*Math.sin(phase*3));
      samples[start+i]+=.235*tone*Math.min(1,i/95)*(1-t)**1.5;
    }
  }
  return samples;
}

export function renderGameAudio(game) {
  const settings=gameAudio(game);
  const clips={};
  if(settings.style!=='off')clips.music=scoreLoop(settings);
  if(settings.effects!=='off'){
    for(const [key,parts] of Object.entries(cues)) clips[key]=soundCue(parts,settings.effects==='soft');
  }
  return clips;
}
