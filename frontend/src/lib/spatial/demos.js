import { sceneIdeas, gameIdeas } from './ideas.js';
import { gameIdeaProject } from './game.js';
import { newProject } from './projects.js';
import { sampleScene } from './samples.js';
import { isFree, sourceProject } from './free.js';
import { splitGame } from './gameFiles.js';

const sceneSources={
  'moon-market':()=>import('./moon-market.js?raw'),
  mail:()=>import('./mail.js?raw'),
  neon:()=>import('./neon.js?raw'),
  crescent:()=>import('./crescent.js?raw'),
  'orbital-clock':()=>import('./orbital-clock.js?raw'),
};
export const examples={game:gameIdeas,'3d':sceneIdeas};
const starters={
  '3d':sceneIdeas.find(idea=>idea.scene==='beacon'),
  game:gameIdeas.find(idea=>idea.mode==='platform'),
};
export const exampleId=idea=>'demo:'+(idea.scene || (idea.mode==='html'?'tide-defense':'game-'+idea.mode));

export const siteDemos=Object.fromEntries(Object.entries(examples).map(([kind,ideas])=>[
  kind,ideas.map(idea=>({id:exampleId(idea),title:idea.title,idea})),
]));

export function isSiteDemo(kind,id) {
  return siteDemos[kind].some(item=>id===item.id);
}

// The editor follows the project format. The workspace follows the user's
// choice, so a Three.js or HTML example can stay alongside the other demos.
export function inFreeWorkspace(draft) {
  return isFree(draft.project) && !draft.demo && !isSiteDemo(draft.project.mode==='html'?'game':'3d',draft.id);
}

function demoDraft(kind,idea,project) {
  return {...newProject(kind,idea.title,project),id:exampleId(idea),prompt:idea.prompt,modify:true,demo:true};
}

// Both starting examples are editable locally, even before any source bundles load.
export function inspirationDemo(kind) {
  const idea=starters[kind];
  return demoDraft(kind,idea,kind==='3d'?sampleScene(idea.scene):gameIdeaProject(idea));
}

export async function exampleProject(kind,idea){
  if(!examples[kind].includes(idea))throw new Error('未找到示例。');
  if(idea===starters[kind])return inspirationDemo(kind);
  if(kind==='3d'){
    const {default:code}=await sceneSources[idea.scene]();
    return demoDraft(kind,idea,sourceProject(kind,code));
  }
  if(idea.mode==='html'){
    const {default:html}=await import('./tide-defense.html?raw');
    return demoDraft(kind,idea,splitGame(sourceProject(kind,html)));
  }
  return demoDraft(kind,idea,gameIdeaProject(idea));
}

// Rows are newest first. Only migrate reserved IDs, never copies or imports.
export function restoreDemos(kind,rows) {
  const starter=starters[kind];
  const id=exampleId(starter);
  if(kind==='3d')return rows.map(row=>{
    const demo=siteDemos[kind].find(item=>item.id===row.id);
    if(!demo || row.pending || row.checkpoint)return row;
    return row.prompt===demo.idea.prompt && row.demo ? row : {...row,prompt:demo.idea.prompt,demo:true};
  });
  let found=false;
  return rows.flatMap(row=>{
    if(row.id!=='demo:platform' && row.id!==id)return [row];
    if(found)return [];
    found=true;
    return [row.id===id?row:{...inspirationDemo(kind),updated:row.updated}];
  });
}

export function editDraft(kind,draft,values) {
  if (isSiteDemo(kind,draft.id)) {
    // Simply selecting a tool or the current setting should not create a copy.
    const changed=Object.keys(values).filter(key=>key==='project'
      ? JSON.stringify(values.project)!==JSON.stringify(draft.project)
      : values[key]!==draft[key]);
    if (!changed.length) return draft;
    if (changed.some(key=>key!=='modify' && key!=='effort' && key!=='model')) {
      return {...draft,id:crypto.randomUUID(),title:draft.title+' · 副本',...values,updated:Date.now()};
    }
  }
  return {...draft,...values,updated:Date.now()};
}
