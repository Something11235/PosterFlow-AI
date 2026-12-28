// A crash can leave a "running" snapshot in IndexedDB. The browser drops
// Web Locks when a tab ends, so never use that snapshot as a heartbeat.
const here=new Set();
const lockName=(owner,id)=>"posterflow.agent."+owner+"."+id;

export async function withAgentLock(owner,id,run,locks=globalThis.navigator?.locks){
  const name=lockName(owner,id);
  const execute=async lock=>{
    if(!lock||here.has(name))return run(null);
    here.add(name);
    try{return await run(lock);}
    finally{here.delete(name);}
  };
  return locks?.request?locks.request(name,{ifAvailable:true},execute):execute(true);
}

export async function activeAgentRows(owner,entries,locks=globalThis.navigator?.locks){
  const elsewhere=new Set();
  if(locks?.query&&entries.some(item=>item.status==="running"&&!here.has(lockName(owner,item.id)))){
    try{
      const {held}=await locks.query();
      for(const lock of held)elsewhere.add(lock.name);
    }catch{ /* A disabled lock manager gives no live evidence. */ }
  }
  return entries.flatMap(item=>{
    const name=lockName(owner,item.id);
    const tasks=item.tasks||[];
    if(item.status!=="running"||here.has(name)||elsewhere.has(name))return tasks;
    return tasks.map(t=>t.status!=="running"?t:{...t,status:"unknown",
      hint:t.id===item.id?"本机处理已暂停。打开总任务核对进度后继续。":"原单状态待核对，请从总任务继续，避免重复提交。"});
  });
}
