import { sceneIdeas, gameIdeas } from './ideas.js';
import { gameIdeaProject, gameProject } from './game.js';
import { newProject } from './projects.js';
import { sampleScene } from './samples.js';
import { isFree, sourceProject } from './free.js';

// Only these reserved IDs identify originals. Existing UUIDs, including older
// saved examples and same-name imports, always remain personal projects.
const defaults = {
  '3d': {id:'demo:beacon',title:'潮汐灯塔'},
  game: {id:'demo:platform',title:'流光山谷'},
};

const sceneSources={
  mail:()=>import('./mail.js?raw'),
  neon:()=>import('./neon.js?raw'),
  crescent:()=>import('./crescent.js?raw'),
  'orbital-clock':()=>import('./orbital-clock.js?raw'),
};
export const examples={game:gameIdeas,'3d':sceneIdeas};
export const exampleId=idea=>'demo:'+(idea.scene || (idea.mode==='html'?'tide-defense':'game-'+idea.mode));

export const siteDemos=Object.fromEntries(Object.entries(examples).map(([kind,ideas])=>[
  kind,[defaults[kind],...ideas.map(idea=>({id:exampleId(idea),title:idea.title,idea}))],
]));

export function isSiteDemo(kind,id) {
  return siteDemos[kind].some(item=>id===item.id);
}

// The editor follows the project format. The workspace follows the user's
// choice, so a Three.js or HTML example can stay alongside the other demos.
export function inFreeWorkspace(draft) {
  return isFree(draft.project) && !draft.demo && !isSiteDemo(draft.project.mode==='html'?'game':'3d',draft.id);
}

export async function exampleProject(kind,idea){
  if(!examples[kind].includes(idea))throw new Error('未找到示例。');
  let project;
  if(kind==='3d'){
    const {default:code}=await sceneSources[idea.scene]();
    project=sourceProject(kind,code);
  }else if(idea.mode==='html'){
    const {default:html}=await import('./tide-defense.html?raw');
    project=sourceProject(kind,html);
  }else project=gameIdeaProject(idea);
  return {...newProject(kind,idea.title,project),id:exampleId(idea),prompt:idea.prompt,modify:true,demo:true};
}

export function inspirationDemo(kind) {
  const {id,title}=defaults[kind];
  const project=kind==='3d'?sampleScene('beacon'):gameProject();
  return {...newProject(kind,title,project),id};
}

export function editDraft(kind,draft,values) {
  if (isSiteDemo(kind,draft.id)) {
    // Simply selecting a tool or the current setting should not create a copy.
    const changed=Object.keys(values).filter(key=>key==='project'
      ? JSON.stringify(values.project)!==JSON.stringify(draft.project)
      : values[key]!==draft[key]);
    if (!changed.length) return draft;
    if (changed.some(key=>key!=='modify')) {
      return {...draft,id:crypto.randomUUID(),title:draft.title+' · 副本',...values,updated:Date.now()};
    }
  }
  return {...draft,...values,updated:Date.now()};
}
