// Small, owner-scoped records and optional Blobs. Callers never pass service
// profiles or auth headers. The mutation callback runs in a single IDB transaction.
const dbName="posterflow-creative-records";
const request=q=>new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});

async function access(owner,kind,write,run) {
  if (!owner || typeof owner!=="string" || !kind) throw new Error("请先确认当前账号。");
  const open=indexedDB.open(dbName,1);
  open.onupgradeneeded=()=>{
    const store=open.result.createObjectStore("records",{keyPath:["owner","kind","id"]});
    store.createIndex("scope",["owner","kind"]);
  };
  const db=await request(open);
  const tx=db.transaction("records",write?"readwrite":"readonly"), store=tx.objectStore("records");
  const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
  done.catch(()=>{});
  try {
    const result=await run(store);
    await done;
    if(write) window.dispatchEvent(new CustomEvent("posterflow:creative-change",{detail:{owner,kind}}));
    return result;
  } catch(error) {
    try {tx.abort();} catch { /* commit failed */ }
    if(error?.name==="QuotaExceededError")throw new Error("本机空间不足，请先备份并释放空间。");
    throw error;
  } finally {db.close();}
}

export function records(owner,kind){
  return access(owner,kind,false,async store=>(await request(store.index("scope").getAll([owner,kind])))
    .sort((a,b)=>b.updatedAt-a.updatedAt));
}
export function record(owner,kind,id) {
  return access(owner,kind,false,store=>request(store.get([owner,kind,id])));
}
export function changeRecord(owner,kind,id,update,index) {
  if (!id || typeof id!=="string") throw new Error("请选择要修改的记录。");
  return access(owner,kind,true,async store=>{
    const previous=await request(store.get([owner,kind,id]));
    const next=update(previous);
    if (next?.then) throw new Error("请先准备文件再保存。");
    if (!next) {
      if(index)await request(store.delete([owner,kind+'-index',id]));
      await request(store.delete([owner,kind,id]));return null;
    }
    const row={...next,owner,kind,id,updatedAt:Date.now(),revision:(previous?.revision||0)+1};
    if(index)await request(store.put({...index(row),owner,id,kind:kind+'-index',updatedAt:row.updatedAt}));
    await request(store.put(row));
    return row;
  });
}
export function saveRecord(owner,kind,id,data){return changeRecord(owner,kind,id,()=>data);}
export function deleteRecord(owner,kind,id,expectedRevision) {
  return changeRecord(owner,kind,id,current=>{
    if(expectedRevision && current?.revision!==expectedRevision)throw new Error("内容已变化，请刷新后再操作。");
    return null;
  });
}
