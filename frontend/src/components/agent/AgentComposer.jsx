import {useEffect,useEffectEvent,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {ArrowRight,ChevronDown,FilePlus2,Paperclip,BookOpen,FolderOpen,X} from "lucide-react";
import {AssetDrawer} from "../AssetShelf.jsx";
import ChatWorkspace from "../ChatWorkspace.jsx";
import {AgentConversation,AgentChatInput} from "./AgentConversation.jsx";
import {DISCUSSION_CONTEXT,rememberQuestion,takeQuestion} from "../../lib/agent/discussion.js";
import {assetFile,assetLink} from "../../lib/personalAssets.js";
import {records} from "../../lib/creativeStore.js";
import {DEMO_BRIEF} from "../../lib/motion/plan.js";
import {draftRecord,saveDraft,addInput,checkAssets,classify,uniqueAgentName} from "../../lib/agent/store.js";
import {planGoal} from "../../lib/agent/plan.js";
import {CINEMATIC_PRESET} from "../../lib/cinematicPreset.js";

const samples=[
  ["宣传片",DEMO_BRIEF+" 同时导出横版与竖版，另给封面和字幕。"],
  ["产品提案","为虚构品牌「澄音 H1」做一份五页 PPT、两张海报和一张报价表。产品是深蓝色耳机，面向通勤人群。样品报价 269 元，数量 20 副。"],
  ["互动作品","为虚构品牌「澄音 H1」制作可旋转的 3D 展品和一个接住音符的小游戏，配色用深蓝和湖蓝。"],
];
const blank={goal:"",assets:[],options:{}};

function Pickers({owner,add,busy}){
  const [data,list]=useState(null),[error,setError]=useState("");
  async function load(){
    const {listLocalWorks}=await import("../../lib/localWorksStore.js");
    const {fetchProjects}=await import("../../lib/spatial/projects.js");
    const [works,recipes,scenes,games]=await Promise.all([listLocalWorks(owner),records(owner,"recipe"),
      fetchProjects(owner,"3d"),fetchProjects(owner,"game")]);
    const ready=(items,kind)=>items.filter(r=>!r.pending).map(({id,title,updated})=>({kind,id,title,updated}));
    list({works,recipes,projects:[...ready(scenes,"3d"),...ready(games,"game")]});
  }
  async function pickStudio({kind,id,updated}){
    const {fetchProjects,exportFile}=await import("../../lib/spatial/projects.js");
    const row=(await fetchProjects(owner,kind)).find(r=>r.id===id);
    if(!row||row.pending||row.updated!==updated)throw new Error("工程已更新，请重新打开作品列表。");
    const json=exportFile(kind,{title:row.title,project:row.project});
    await add([new File([json],row.title+".posterflow.json",{type:"application/json"})],
      {origin:"交互工程",link:{id,version:updated}});
  }
  async function pick(item){
    const {getLocalWorkBlob}=await import("../../lib/localWorksStore.js");
    const blob=await getLocalWorkBlob(owner,item.id);
    if(!blob?.size)throw new Error("原件缺失，先到我的作品重连文件夹。");
    return add([new File([blob],item.filename,{type:blob.type})],{origin:"作品",link:{id:item.id}});
  }
  return <div className="pa-pickers">
    <AssetDrawer owner={owner} imagesOnly label="我的资产" onPick={(item,v)=>add([assetFile(item,v)],{origin:"资产",link:assetLink(item,v)})}/>
    <details onToggle={e=>{if(e.currentTarget.open)load().catch(e=>setError(e.message));}}>
      <summary><FolderOpen size={15}/> 作品与配方 <ChevronDown size={13}/></summary>
      {error&&<small role="alert">{error}</small>}
      {data&&!data.works.length&&!data.recipes.length&&!data.projects.length&&<p>暂无本机作品或配方。可直接选择文件。</p>}
      {data?.projects.map(item=><button key={item.id} type="button" disabled={busy} onClick={()=>pickStudio(item).catch(e=>setError(e.message))}>
        {item.kind==="3d"?"3D":"游戏"} · {item.title}</button>)}
      {data?.works.map(item=><button key={item.id} type="button" disabled={busy} onClick={()=>pick(item).catch(e=>setError(e.message))}>{item.filename}</button>)}
      {data?.recipes.map(item=><button key={item.id} type="button" disabled={busy} onClick={()=>add([new File([JSON.stringify({
        title:item.title,prompt:item.prompt,negativePrompt:item.negativePrompt,model:item.model,
      })],item.title+".json",{type:"application/json"})],{kind:"recipe",origin:"配方",link:{id:item.id}})}>{item.title}</button>)}
    </details>
  </div>;
}

export default function AgentComposer({owner,onPlan,onImport,seed,serviceHost,admin,session,authHeaders,onLogin,onAccountRefresh}){
  const input=useRef(null),files=useRef(null);
  const [draft,set]=useState(blank),[ready,load]=useState(false),[busy,wait]=useState(false),[error,report]=useState("");
  const {goal,assets,options}=draft;
  const patch=change=>set(prev=>({...prev,...change}));
  const option=(key,value)=>patch({options:{...options,[key]:value}});
  const [queue,enqueue]=useState([]);
  const next=queue[0],locked=busy||!ready||!!next;
  const draftTimer=useRef(null);
  useEffect(()=>{
    let active=true;
    draftRecord(owner).then(saved=>{
      if(!active)return;
      if(seed){set(seed);}
      else if(saved)set({goal:saved.goal,assets:saved.assets,options:saved.options||{},threadId:saved.threadId});
    }).catch(e=>report(e.message)).finally(()=>{if(active)load(true);});
    return ()=>{active=false;};
  },[owner,seed]);
  useEffect(()=>{
    if(!ready)return;
    draftTimer.current=setTimeout(()=>saveDraft(owner,draft).catch(e=>report(e.message)),160);
    return ()=>clearTimeout(draftTimer.current);
  },[ready,draft,owner]);
  // The drop target can be visible before the previous draft has loaded.
  // Keep each user selection in order until both the draft and the last file are ready.
  function add(items,source){
    if(items.length&&!busy)enqueue(queue=>[...queue,{items,source}]);
  }
  const receive=useEffectEvent(async({items,source},signal)=>{
    if(items.length===1&&classify(items[0])==="archive"){
      await onImport(items[0],null,signal);return;
    }
    checkAssets([...assets,...items]);
    const added=[],used=new Set(assets.map(f=>f.name));
    for(const file of items){
      if(signal.aborted)return;
      const info=await addInput(owner,file,source);
      info.name=uniqueAgentName(info.name,used);
      used.add(info.name);
      added.push(info);
    }
    if(!signal.aborted)patch({assets:[...assets,...added]});
  });
  useEffect(()=>{
    if(!ready||!next)return;
    const request=new AbortController();
    const {signal}=request;
    report("");
    receive(next,signal).catch(e=>{if(!signal.aborted)report(e.message);}).finally(()=>{
      if(!signal.aborted)enqueue(queue=>queue.slice(1));
    });
    return ()=>request.abort();
  },[next,ready]);
  async function submit(){
    if(locked||goal.length>6000)return;
    wait(true);report("");
    try{
      const plan=planGoal(goal,assets,options);
      if(plan.questions.length){report([...new Set(plan.questions)].join(" "));return;}
      clearTimeout(draftTimer.current);
      await onPlan(plan);
    }catch(e){report(e.message);}finally{wait(false);}
  }
  const sample=()=>{
    const kept=goal.replace(CINEMATIC_PRESET.text,"").trim();
    patch({goal:(kept?kept+"\n":"")+DEMO_BRIEF});
    report("");input.current?.focus();
  };
  const signedIn=Boolean(session?.user?.id);
  const [question,keepQuestion]=useState("");
  useEffect(()=>{
    if(signedIn){
      const text=takeQuestion();
      if(text)keepQuestion(text);
    }
  },[signedIn]);
  function login(message){
    if(!signedIn)rememberQuestion(message?.text);
    onLogin?.();
  }
  function renderComposer(chat){
    const blocked=locked||chat.busy||Boolean(chat.pending)||chat.reading||chat.waiting;
    const talking=chat.turns.length>0;
    function fillGoal(value){
      patch({goal:value});
      report("");
      requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(value.length,value.length);});
    }
    return <div className={"pa-create"+(talking?" has-conversation":"")}>
    {serviceHost&&createPortal(chat.serviceButton,serviceHost)}
    {!talking&&<div className="pa-intro"><h2>这次想做什么？</h2>
      <p>还没想好？跟我聊聊。方向定了，就可以查看方案。</p>
    </div>}
    <AgentConversation chat={chat} locked={locked} goal={goal} onUse={fillGoal}/>
    {question&&<div className="pa-login-question" role="group" aria-label="登录前的问题">
      <span>登录前的问题还在。只带入文字，不会自动发送。</span>
      <button type="button" onClick={()=>keepQuestion("")}>忽略</button>
      <button type="button" disabled={blocked||!!(goal.trim()&&goal.length+question.length+1>6000)}
        onClick={()=>{fillGoal(goal.trim()?goal+"\n"+question:question);keepQuestion("");}}>
        {goal.trim()?"追加问题":"带入问题"}
      </button>
    </div>}
    <section className="pa-compose" data-agent="goal" onPaste={e=>{
      if(e.clipboardData.files.length){
        e.preventDefault();
        if(!chat.busy&&!chat.pending&&!chat.waiting)void add(Array.from(e.clipboardData.files));
        else report("对话结束后再添加制作附件。");
      }
    }} onDragOver={e=>e.preventDefault()} onDrop={e=>{
      e.preventDefault();
      if(!chat.busy&&!chat.pending&&!chat.waiting)void add(Array.from(e.dataTransfer.files));
      else report("对话结束后再添加制作附件。");
    }}>
      <AgentChatInput chat={chat} signedIn={signedIn}/>
      {assets.length>0&&<div className="pa-chips">{assets.map(item=><span key={item.id}>
        <Paperclip size={14}/>{item.importName?item.importName+" · 工程副本":item.name} {item.link?.number&&"V"+item.link.number}
        <button type="button" disabled={locked} aria-label={"移除 "+(item.importName||item.name)} onClick={()=>patch({assets:assets.filter(a=>a.id!==item.id)})}><X size={13}/></button></span>)}</div>}
      <div data-agent="inputs" className="pa-inputs">
        <input type="file" ref={files} disabled={blocked} multiple hidden aria-label="添加任务附件" onChange={e=>{const items=Array.from(e.target.files);e.target.value="";void add(items);}}/>
        <div className="pf-row"><button type="button" data-agent="production-file" title="原图、脚本或配乐用于制作，不随聊天发送" disabled={blocked} onClick={()=>files.current.click()}><FilePlus2 size={15}/>添加制作附件</button>
          <small>{next?"正在读取 "+next.items.length+" 个文件…":!ready?"正在读取本机草稿…":"可拖入工程包 · 不随对话发送"}</small></div>
        <Pickers owner={owner} add={add} busy={blocked}/>
      </div>
      <div className="pa-start" data-agent="plan">
        <div><strong>本机规划 · 0 积分</strong><small>{goal.length>6000?"可以继续对话。查看方案前，请把要求精简到 6000 字符以内。":"使用输入框内容和制作附件，执行前另行确认"}</small></div>
        <button type="button" className="pa-plan-button" disabled={!goal.trim()||blocked||goal.length>6000} onClick={submit}>查看方案<ArrowRight size={16}/></button>
      </div>
      {error&&<div role="alert">{error} {error.includes("澄音")&&<button onClick={sample}>使用示例耳机</button>}</div>}
    </section>
    <details className="pa-prefs">
      <summary>制作偏好与预算</summary>
      <div className="pf-row"><label>平台积分上限 <input type="number" disabled={locked} value={options.budget||""} min={0} step=".0001" placeholder="0" onChange={e=>option("budget",e.target.value)}/></label>
        <label><input type="checkbox" disabled={locked} checked={!!options.uploadsOnly} onChange={e=>option("uploadsOnly",e.target.checked)}/> 只用提供的素材</label>
        <label><input type="checkbox" disabled={locked} checked={!!options.allowCustom} onChange={e=>option("allowCustom",e.target.checked)}/> 允许选用自带 Key</label>
      </div>
      <small>不填预算时仅执行免费步骤。自带 Key 由服务商计费，实价可能未知。查看方案不会发起调用。</small>
    </details>
    <div className="pa-samples"><span><BookOpen size={15}/> 试用虚构产品</span>
      {samples.map(([label,text])=><button key={label} disabled={blocked} onClick={()=>{patch({goal:text});report("");input.current?.focus();}}>{label}</button>)}
    </div>
  </div>;
  }
  return <ChatWorkspace {...{owner,signedIn,admin,authHeaders,onAccountRefresh}} onLogin={login} agent={{
    historyKey:"posterflow.agent-chat.v1:"+owner,context:DISCUSSION_CONTEXT,
    input,locked,inputId:"pa-goal",describedBy:"pa-chat-cost",
    placeholder:draft.threadId?"继续聊聊，或写下制作要求…":"例如，我想为每天通勤的人设计一款产品，能帮我找找方向吗？",
    copyFiles:items=>{checkAssets([...assets,...items]);add(items,{origin:"对话附件"});},
    draft:goal,onDraft:value=>{patch({goal:value});report("");},
    threadId:draft.threadId,selectThread:threadId=>patch({threadId}),renderComposer,
  }}/>;
}
