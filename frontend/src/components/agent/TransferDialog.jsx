import {useState,useEffect,useRef} from "react";
import {createPortal} from "react-dom";
import {fromSelection,selectedRequest,selectedRole,selectionFiles} from "../../lib/agent/transfer.js";
import "./transfer.css";

export default function TransferDialog({owner,turn,pictures,character,close,onCopy,onRole,forPicture=false}){
  const ref=useRef(null);
  const [card,setCard]=useState(()=>character?selectedRole(character):null);
  const [input]=useState(()=>turn?selectedRequest(turn,pictures):{goal:"请为「"+card.name+"」写一段剧情和台词。",docs:[],images:[]});
  const [goal,write]=useState(input.goal),[agreed,agree]=useState(false),[skip,remove]=useState([]);
  const [busy,wait]=useState(false),[error,report]=useState("");
  useEffect(()=>{
    const dialog=ref.current;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const checkbox=(id,label)=><label className="pa-transfer-check"><input type="checkbox" checked={!skip.includes(id)}
    onChange={e=>remove(e.target.checked?skip.filter(k=>k!==id):[...skip,id])}/>{label}</label>;
  const selection={
    docs:input.docs.filter((_,i)=>!skip.includes("d"+i)),
    images:input.images.filter((_,i)=>!skip.includes("i"+i)),
  };
  async function confirm(){
    if(busy||card&&!agreed)return;
    wait(true);report("");
    try{
      if(onRole)await onRole(selectionFiles({card})[0]);
      else if(onCopy)await onCopy(selectionFiles(selection).map(item=>item.file));
      else await fromSelection(owner,{goal,card,...selection});
      close(true);
    }catch(e){report(e.message);wait(false);}
  }
  return createPortal(<dialog className="pa-transfer" ref={ref} aria-labelledby="pa-transfer-title"
    onCancel={e=>{e.preventDefault();if(!busy)close(false);}}>
    <h2 id="pa-transfer-title">{forPicture?"选用生图参考图":onCopy?"选用对话附件":"带入 Agent"}</h2>
    <p>{forPicture?"把勾选的对话图片转为制作附件，未选图片从这条消息移除。这里使用的是压缩图，需要原图请点「添加制作附件」。":onCopy?"只复制勾选的图片和已读文字。对话图片已压缩，需要原图请直接点「添加制作附件」。":card?"仅带入下方公开简介与署名。不会读取私聊、角色指令、记忆或世界书。":"只使用这一条要求和勾选的附件。不会带入上文、回复或服务配置。"}</p>
    {!onCopy&&!onRole&&<label>本次要求<textarea value={goal} onChange={e=>write(e.target.value)} rows="4" maxLength={6000}/></label>}
    {card&&<>
      <div className="pa-transfer-card"><strong>{card.name}</strong><p>{card.description}</p></div>
      <label>作者与改编者<input readOnly={!!selectedRole(character).author} maxLength={600} value={card.author} onChange={e=>setCard({...card,author:e.target.value})}/></label>
      <label>来源与作品页<input readOnly={!!selectedRole(character).source} maxLength={2300} value={card.source} onChange={e=>setCard({...card,source:e.target.value})}/></label>
      <label className="pa-transfer-check"><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/>我有权在本次创作中使用以上资料。公开发布需另行确认。</label>
    </>}
    {input.docs.map((f,i)=><div key={i}>{checkbox("d"+i,f.name+(f.partial?" · 摘录":" · 已读文字"))}
      <details><summary>查看文字范围 · {f.text.length} 字符</summary><pre>{f.text}</pre></details></div>)}
    {input.images.map((image,i)=><div key={i}>{checkbox("i"+i,<>附图 {i+1}<img src={image} alt={"附图 "+(i+1)}/></>)}</div>)}
    {input.missing>0&&<p>原消息有 {input.missing} 张图片没有留存。请在制作附件中重新添加。</p>}
    {error&&<p role="alert">{error}</p>}
    <small>{forPicture?"这一步只在本机准备图片，不会提交或扣费。":"附件保存在本机。提交制作时才会使用。"}</small>
    <footer><button type="button" disabled={busy} onClick={()=>close(false)}>取消</button>
      <button type="button" disabled={busy||(onCopy?!selection.docs.length&&!selection.images.length:!goal.trim()||!!card&&!agreed)}
        onClick={confirm}>{onRole?"选用并核对":forPicture?"用作参考图":onCopy?"添加到制作附件":"带入并查看方案"}</button></footer>
  </dialog>,document.body);
}
