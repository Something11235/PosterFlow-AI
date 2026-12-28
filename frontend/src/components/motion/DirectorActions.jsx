import {Sparkles} from "lucide-react";
import {updateMotion} from "../../lib/motion/store.js";

const labels={input:"普通输入",cache_read:"缓存读取",cache_write:"缓存写入",cache_write_1h:"一小时缓存写入",output:"输出"};
const cost=recent=>recent.custom?"自带 Key · 服务商费用未知":recent.charge==null?"费用请查积分记录":recent.charge+" 积分";

export function ShotCommand({direction,service,doc,session,onLogin,run}){
  const locked=doc.lockBrand||doc.lockCopy;
  const disabled=locked||service.paused||!service.configured;
  const rates=service.selected?.credits_per_million;
  return <details style={{width:"100%"}}>
    <summary><Sparkles size={14} style={{display:"inline"}}/> AI 单镜重绘</summary>
    <p>{service.label||service.model} · {service.custom?"自带 Key，实价由服务商确定，不扣平台积分":"按实际 Token 结算积分"}</p>
    {!service.custom&&rates&&<small>每百万 Token 积分　{Object.entries(labels).filter(([k])=>rates[k]!=null)
      .map(([k,name])=>name+" "+rates[k]).join(" · ")}</small>}
    <p>仅发送本镜的文字设计、画幅、时长、节奏、已有绘制源码与本次要求。图片与声音留在本机。单次请求，不联网检索、不自动续写。</p>
    {disabled?<small>{locked?"台词或品牌色已锁定，暂不能替换脚本。":service.paused?"该模型已暂停。":"请返回代码视频核对服务配置。"}</small>:
      <button type="button" disabled={!direction.trim()} onClick={()=>session?run(direction):onLogin()}>{session?"确认并重绘本镜":"登录后使用 AI 重绘"}</button>}
  </details>;
}

export function ShotReceipt({row,owner,act,accept,busy,run,inspect}){
  const {pending,candidate,latest,doc}=row;
  if(!pending&&!latest)return null;
  const id=pending?.id||latest?.id;
  function discard(){
    if(pending&&!confirm("结果仍可能在服务商处执行和计费。确定已核对原单，并解除本机等待吗？"))return;
    act("保存工程",async()=>accept(await updateMotion(owner,row,r=>({...r,pending:null,candidate:null}))));
  }
  return <div className="mv-receipt" style={{marginBottom:12}}>
    <small>第 {doc.order.indexOf(id)+1} 镜 · {pending?pending.model||pending.turn?.model:latest.model} · {pending?"等待核对原单":cost(latest)}</small>
    {pending&&<>
      <small>{pending.custom?"自带 Key 不自动重发，请向服务商查询费用及状态。":"只查询原任务，不重复提交。"} {pending.turn?.rid}</small>
      <div className="pf-row">
        {!pending.custom&&<button type="button" disabled={busy} onClick={()=>run(pending.direction,true)}>查询原单</button>}
        <button type="button" disabled={busy} onClick={discard}>已核对，解除等待</button>
      </div>
    </>}
    {candidate&&<>
      <small>绘制建议已保存。只在隔离环境试绘，采用前不会覆盖原画面。</small>
      <div className="pf-row">
        <button type="button" disabled={busy} onClick={inspect}>复检并预览</button>
        <button type="button" disabled={busy} onClick={discard}>放弃建议</button>
      </div>
    </>}
  </div>;
}
