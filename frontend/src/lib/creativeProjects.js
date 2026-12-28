import {records} from "./creativeStore.js";
import {activeAgentRows} from "./agent/activity.js";

export function openCreativeProject(source,id){
  if(!id||!["motion","agent"].includes(source))return false;
  const url=new URL(location.href);
  for(const key of ["works","post","task","motion","videoMode","refine"])url.searchParams.delete(key);
  if(source==="motion"){
    url.searchParams.set("area","video");
    url.searchParams.set("videoMode","code");
    url.searchParams.set("motion",id);
  }else{
    url.searchParams.set("area","agent");
    url.searchParams.set("task",id);
  }
  history.pushState(history.state,"",url);
  window.dispatchEvent(new PopStateEvent("popstate"));
  return true;
}

// Project lists never read long scripts, audio, videos or attachments.
export function motionIndex(row){
  const last=row.latest,waiting=row.pending;
  return {title:row.name,version:row.doc.version,frames:row.frames,ratio:row.ratio,fps:row.fps,
    ...(last&&{last:{id:last.rid,at:last.at,custom:last.custom,model:last.model,shot:row.doc.order.indexOf(last.id)+1}}),
    ...(waiting&&{waiting:{id:waiting.customId||waiting.turn?.rid,model:waiting.model||waiting.turn?.model,
      custom:waiting.custom,shot:row.doc.order.indexOf(waiting.id)+1}})};
}

export const projectSources=["motion","agent"];
async function motionProjects(owner){
  const [rows,logs]=await Promise.all([records(owner,"motion-index"),records(owner,"motion-export")]);
  const byId=new Map(logs.map(row=>[row.id,row]));
  return rows.map(row=>({...row,log:byId.get(row.id)}));
}
export async function creativeWorks(owner){
  const [videos,agents]=await Promise.all([motionProjects(owner),records(owner,"agent-index")]);
  return [...videos.map(({id,title,waiting,log,ratio,frames,fps,version,updatedAt})=>{
    const output=log?.status==="complete"&&log.version===version;
    return {id,title,updatedAt:Math.max(updatedAt,log?.updatedAt||0),type:"motion",pending:!!waiting,output,
      format:"分镜 v"+version+" · "+ratio+" · "+(frames/fps).toFixed(1)+" 秒"+(output?" · "+log.short+"p":"")};
  }),...agents.map(({id,title,updatedAt,version,count,status})=>({id,title,updatedAt,type:"agent",output:count>0,
    pending:status==="unknown",format:"Agent v"+version+" · "+count+" 个已核对文件"}))];
}

export async function creativeTasks(owner,source,authHeaders){
  if(source==="agent"){
    const saved=await records(owner,"agent-index");
    const all=authHeaders&&owner!=="guest"?
      await (await import("./agent/server.js")).mergeRemote(authHeaders,saved).catch(()=>saved):saved;
    const local=await activeAgentRows(owner,saved);
    return local.concat(all.filter(r=>r.remote).map(r=>({projectId:r.id,id:r.id,createdAt:r.updatedAt,
      status:r.status==="completed"?"completed":r.status==="failed"?"failed":"unknown",
      title:r.title,hint:"服务端进度 · "+r.done+"/"+r.total+" 步，等待重连本机文件"})));
  }
  return (await motionProjects(owner)).flatMap(r=>{
    const jobs=[];
    for(const item of [r.last,r.waiting])if(item?.id)jobs.push({
      projectId:r.id,id:item.id,createdAt:item.at||r.updatedAt,title:r.title+" · 第 "+item.shot+" 镜",
      status:item===r.last?"completed":"unknown",billing:item.custom?"custom":"platform",model:item.model,
      hint:item===r.last?"单镜重绘已返回，打开工程核对试绘结果。":"打开工程查询原单，避免重复提交。"
    });
    if(r.log&&!r.log.agentId){
      const log=r.log,live=liveExports.has(owner+"/"+r.id);
      jobs.push({id:"export-"+r.id,projectId:r.id,createdAt:log.updatedAt,billing:"free",title:r.title+" · 导出 v"+log.version,
        status:log.status==="complete"?"completed":log.status==="failed"?"failed":live?"running":"unknown",
        model:log.short+"p · "+log.fps+" fps",error:log.error,hint:log.completed+" / "+log.total+" 镜已保存"+
          (!live&&log.status!=="complete"?"，打开工程继续。":"")});
    }
    return jobs;
  });
}
const liveExports=new Set();
export function markExport(owner,id,active){
  if(active)liveExports.add(owner+"/"+id);else liveExports.delete(owner+"/"+id);
}
