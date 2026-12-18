import {GAME_SAMPLE_RATE, gameAudio, renderGameAudio} from './score.js';

// One audio context per active player. Leave preview cards and muted games
// silent and inexpensive until a user actually starts playback.
export function createGameSound(game) {
  const {style,effects}=gameAudio(game);
  const Context=globalThis.AudioContext || globalThis.webkitAudioContext;
  let available=!!Context && (style!=='off' || effects!=='off');
  let context,buffers,music;
  const voices=new Set();

  function play(key,loop=false){
    const buffer=buffers?.[key];
    if(!buffer)return;
    const voice=context.createBufferSource();
    voice.buffer=buffer;
    voice.loop=loop;
    voice.connect(context.destination);
    voices.add(voice);
    voice.onended=()=>{
      voices.delete(voice);
      voice.disconnect();
      if(!voices.size && (key==='won' || key==='lost'))pause();
    };
    voice.start();
    return voice;
  }
  function start(){
    if(!available)return false;
    try {
      if(!context) {
        context=new Context();
        buffers={};
        for(const [key,pcm] of Object.entries(renderGameAudio(game))){
          const buffer=context.createBuffer(1,pcm.length,GAME_SAMPLE_RATE);
          buffer.getChannelData(0).set(pcm);
          buffers[key]=buffer;
        }
      }
      // A reset can enqueue suspend() just before a restart. Queue resume()
      // even when the browser has not reported that state change yet.
      context.resume().catch(()=>{});
      if(!music)music=play('music',true);
      return true;
    } catch {
      // Audio support is optional in embedded browsers.
      available=false;
      destroy();
      return false;
    }
  }
  function pause(){
    if(context && context.state!=='closed')context.suspend().catch(()=>{});
  }
  function stop(){
    for(const voice of voices){
      voice.onended=null;
      voice.stop();
      voice.disconnect();
    }
    voices.clear();
    music=null;
  }
  function cue(key){
    if(!context || !key)return;
    if(key==='won' || key==='lost') {
      stop();
      if(!buffers[key])pause();
    }
    play(key);
  }
  function destroy(){
    stop();
    if(context)context.close().catch(()=>{});
    context=null;buffers=null;
  }
  return {get available(){return available;},start,pause,cue,reset(){stop();pause();},destroy};
}
