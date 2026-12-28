import {useEffect} from "react";
import {collectWorks} from "./myWorks.js";

const locations={
  agent:["posterflow-creative-records",(owner,id)=>[owner,"agent",id],"records"],
  motion:["posterflow-creative-records",(owner,id)=>[owner,"motion",id],"records"],
  canvas:["posterflow-creation-canvas",(owner,id)=>[owner,id]],
  ppt:["posterflow-ppt-projects",(owner,id)=>id==="initial"?owner:[owner,"presentation",id]],
  game:["posterflow.interactive",(owner,id)=>[owner,"game",id]],
  "3d":["posterflow.interactive",(owner,id)=>[owner,"3d",id]],
};
const key=owner=>"posterflow.recent.1:"+owner;
export function recentState(owner){
  try{
    const raw=JSON.parse(localStorage.getItem(key(owner)));
    if(Array.isArray(raw?.entries))return {hidden:!!raw.hidden,entries:raw.entries.filter(r=>r?.id&&Object.hasOwn(locations,r.type)).slice(0,10),
      visits:raw.visits||{}};
  }catch{ /* storage unavailable */ }
  return {hidden:false,entries:[],visits:{}};
}
export function saveRecent(owner,state){
  try{localStorage.setItem(key(owner),JSON.stringify(state));return true;}catch{return false;}
}
export function forgetRecentProject(owner,type,id){
  const state=recentState(owner);
  const entries=state.entries.filter(item=>item.type!==type||item.id!==id);
  if(entries.length!==state.entries.length)saveRecent(owner,{...state,entries});
}
export function opened(state,item,now){
  if(state.hidden)return state;
  const entry={type:item.type,id:item.id,title:String(item.title||"未命名").slice(0,80),updatedAt:now};
  return {...state,entries:[entry,...state.entries.filter(e=>e.id!==entry.id||e.type!==entry.type)].slice(0,10)};
}
export function useRecentProject(owner,type,id,title,active){
  useEffect(()=>{
    if(owner&&active&&id&&title)saveRecent(owner,opened(recentState(owner),{type,id,title},Date.now()));
  },[owner,type,id,title,active]);
}
export function visitArea(owner,area){
  if(!owner||!["image","video","music","audio","ppt","canvas","game","3d","chat","tavern","materials","community","agent"].includes(area))return;
  const state=recentState(owner);
  if(!state.hidden)saveRecent(owner,{...state,visits:{...state.visits,[area]:(Number(state.visits[area])||0)+1}});
}

// Verify keys only. Opening the homepage never creates an empty project,
// deserializes a canvas or asks a provider for task progress.
async function exists(owner,item){
  const [dbName,makeKey,store='projects']=locations[item.type];
  return new Promise(resolve=>{
    const q=indexedDB.open(dbName);
    q.onupgradeneeded=()=>q.transaction.abort();
    q.onerror=q.onblocked=()=>resolve(false);
    q.onsuccess=()=>{
      const db=q.result;
      try{
        const read=db.transaction(store,"readonly").objectStore(store).count(makeKey(owner,item.id));
        read.onsuccess=()=>resolve(read.result>0);
        read.onerror=()=>resolve(false);
      }catch{resolve(false);}finally{db.close();}
    };
  });
}
export async function recentRows(owner,state){
  if(state.hidden)return [];
  const ok=await Promise.all(state.entries.map(item=>exists(owner,item)));
  return collectWorks({entries:[],files:[],drafts:state.entries.filter((_,i)=>ok[i])}).slice(0,4);
}
