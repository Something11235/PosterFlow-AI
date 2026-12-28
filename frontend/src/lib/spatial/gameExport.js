import {checkGame} from './game.js';
import {downloadBlob, projectTitle} from './projects.js';
import template from './offline.html?raw';
import physics from './play.js?raw';
import visuals from './art.js?raw';
import synth from './score.js?raw';
import sound from './sound.js?raw';
import controller from './player.js?raw';

export function gamePage({title,project}) {
  // All code comes from the bundled player. Never emit model-supplied script.
  const engine=[physics,visuals,synth,sound,controller].join('\n')
    .replace(/^import [^\n]+;[\r\n]*/gm,'').replace(/^export (function|const) /gm,'$1 ');
  const parts={
    TITLE:projectTitle(title).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    ENGINE:engine,
    DATA:JSON.stringify(checkGame(project)).replaceAll('<','\\u003c'),
  };
  return template.replace(/__(TITLE|ENGINE|DATA)__/g,(_,key)=>parts[key]);
}

export async function saveGame(key,draft) {
  if(key==='html'){
    downloadBlob(draft.title,'html',new Blob([gamePage(draft)],{type:'text/html;charset=utf-8'}));
  } else if(key==='godot'){
    const {packGodot}=await import('./godot.js');
    downloadBlob(draft.title,'zip',await packGodot(draft));
  }
}
