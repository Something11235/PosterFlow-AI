import {ConfirmedDraft} from "../LauncherAction.jsx";
import {OrderChoices} from "./AgentImageReply.jsx";
import {canCreateImage,chosenGoal,modelPrompt,choiceQuestion} from "../../lib/agent/dialogueIntent.js";
import {pictureOrder,pictureModels} from "../../lib/agent/pictureOrder.js";
import {artworkText} from "../../lib/agent/pictureLanguage.js";
import {stillOnly} from "../../lib/agent/visualIntent.js";
import {useAgentPictures} from "./useAgentPictures.jsx";
import AgentToolbar from "./AgentToolbar.jsx";
import ShotFilmOptions from "./ShotFilmOptions.jsx";
import {useEffect,useEffectEvent,useRef,useState} from "react";
import {ArrowRight,Workflow,Square,Settings2,ChevronDown,Paperclip,BookOpen,FolderOpen,X} from "lucide-react";
import {AssetDrawer} from "../AssetShelf.jsx";
import ChatWorkspace from "../ChatWorkspace.jsx";
import {AgentConversation,AgentChatInput} from "./AgentConversation.jsx";
import {canvasCommand} from "../../lib/agent/creativeSkills.js";
import {discussionContext} from "../../lib/agent/siteGuide.js";
import {rememberQuestion,takeQuestion} from "../../lib/agent/discussion.js";
import {assetFile,assetLink} from "../../lib/personalAssets.js";
import {records} from "../../lib/creativeStore.js";
import {DEMO_BRIEF} from "../../lib/motion/plan.js";
import {draftRecord,saveDraft,addInput,checkAssets,classify,uniqueAgentName} from "../../lib/agent/store.js";
import {planGoal} from "../../lib/agent/plan.js";
import {CINEMATIC_PRESET} from "../../lib/cinematicPreset.js";

const samples=[
  ["海岸短片","帮我搭个画布，做一条 15 秒的竖屏海岸短片，3 镜，先拍潮汐，再拍礁石，最后海鸟飞远。视频用 Seedance 2.6，1080p"],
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

export default function AgentComposer({owner,context,onPlan,onOpenTask,onNavigate,onImport,seed,serviceHost,admin,session,authHeaders,onLogin,onAccountRefresh}){
  const input=useRef(null),files=useRef(null);
  const [draft,set]=useState(blank),[ready,load]=useState(false),[busy,wait]=useState(false),[error,report]=useState("");
  const {goal,assets,options}=draft;
  const patch=change=>set(prev=>({...prev,...change}));
  const option=(key,value)=>patch({options:{...options,[key]:value}});
  const [folded,fold]=useState(false);
  const [toolTurn,showTools]=useState(null);
  const [queue,enqueue]=useState([]);
  const [automatic,enable]=useState(false);
  const next=queue[0],locked=busy||!ready||!!next;
  const draftTimer=useRef(null),previous=useRef(null);
  useEffect(()=>{
    let active=true;
    draftRecord(owner).then(saved=>{
      if(!active)return;
      previous.current=saved||blank;
      if(seed){set(seed);}
      else if(saved)set({goal:saved.goal,assets:saved.assets,options:saved.options||{},threadId:saved.threadId});
    }).catch(e=>report(e.message)).finally(()=>{if(active)load(true);});
    return ()=>{active=false;};
  },[owner,seed]);
  useEffect(()=>{
    if(!ready)return;
    const prior=previous.current;
    previous.current=draft;
    const store=()=>saveDraft(owner,draft).catch(e=>report(e.message));
    // A pending request already lives in the chat log. Persist its thread
    // selection and the cleared input before the normal typing debounce.
    if(prior?.options?.budget!==draft.options.budget||prior?.threadId!==draft.threadId||prior?.goal&&!draft.goal){
      void store();
      return;
    }
    draftTimer.current=setTimeout(store,160);
    return ()=>clearTimeout(draftTimer.current);
  },[ready,draft,owner]);
  // The drop target can be visible before the previous draft has loaded.
  // Keep each user selection in order until both the draft and the last file are ready.
  function add(items,source){
    fold(false);
    if(items.length&&!busy)enqueue(queue=>[...queue,{items,source}]);
  }
  const receive=useEffectEvent(async({items,source},signal)=>{
    if(items.some(f=>/\.pfcanvas$/i.test(f.name))){
      if(items.length!==1)throw new Error("请一次只打开一份画布草稿。");
      clearTimeout(draftTimer.current);
      await saveDraft(owner,draft);
      const {openCanvasDraft}=await import("../../lib/agent/canvasPackage.js");
      const project=await openCanvasDraft(owner,items[0],signal);
      if(!signal.aborted)window.dispatchEvent(new CustomEvent("posterflow:canvas-project",{detail:{owner,id:project.id}}));
      return;
    }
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
  const creating=useRef(null);
  useEffect(()=>()=>{creating.current?.abort();},[owner]);
  // Resolve a missing option here as well as in chat. Choosing continues the
  // original non-billable action, never a generation or full-access run.
  const [decision,decide]=useState(null);
  function offerChoices(error,action,brief,instruction,model){
    if(!error?.choice||!stillOnly(brief)){report(error?.message||"未能读取生图要求。");return;}
    let choice=error.choice;
    if(choice.kind==="image"||!choice.values?.length){
      const models=pictureModels(assets,context).filter(item=>item.value!==model);
      choice=modelPrompt(choice.kind==="image"?brief:"","image",models);
    }
    if(!choice.values.length){report(error.message);return;}
    report(choice.kind==="image"&&error.choice.kind==="image"?choiceQuestion(choice):error.message);
    decide({action,brief,instruction,model,choice,input:goal});
  }
  function chooseOption(value){
    if(!decision||goal!==decision.input)return;
    const {choice,action,brief,instruction}=decision;
    const model=choice.kind==="image"?value:decision.model;
    const nextGoal=chosenGoal(brief,choice,value);
    if(nextGoal.length>6000){report("请先把要求精简到 6000 字符以内。");return;}
    if(action==="canvas")void buildCanvas(nextGoal,instruction,model);
    else void submit(nextGoal,model);
  }
  async function buildCanvas(brief=goal,instruction="",model){
    if(locked||creating.current||!brief.trim())return;
    decide(null);
    const controller=new AbortController();
    creating.current=controller;
    wait(true);report("");
    try{
      clearTimeout(draftTimer.current);
      await saveDraft(owner,draft);
      const {createAgentCanvas}=await import("../../lib/agent/canvasBuild.js");
      const project=await createAgentCanvas(owner,{goal:brief,instruction,assets,options,context,model},controller.signal);
      if(!controller.signal.aborted)window.dispatchEvent(new CustomEvent("posterflow:canvas-project",{detail:{owner,id:project.id}}));
    }catch(e){
      if(!controller.signal.aborted)offerChoices(e,"canvas",brief,instruction,model);
    }finally{creating.current=null;wait(false);}
  }
  async function startProduction(chat,immediate=false){
    if(immediate!==automatic||locked||creating.current||!goal.trim())return;
    if(!signedIn){onLogin?.();return;}
    if(chat.hasChatFiles){report("请将需要的文件添加为制作附件，再移除对话附件。");return;}
    if(chat.custom){report("自动制作和 AI 参数设计仅使用平台服务。请先切换对话服务。");return;}
    if(!chat.ready){report("正在读取可用模型，请稍后再发送。");return;}
    const controller=new AbortController();
    creating.current=controller;
    wait(true);report("");
    try{
      const {prepareLaunch}=await import("../../lib/agent/automaticPlan.js");
      const {task}=await prepareLaunch({goal,assets,options,context,chatModel:chat.model,signal:controller.signal});
      if(controller.signal.aborted)return;
      if(chat.paused&&task.steps.some(s=>s.model===chat.model))throw new Error("所选对话模型已暂停，请更换模型。");
      clearTimeout(draftTimer.current);
      await onPlan(task,immediate?controller.signal:undefined);
    }catch(e){
      if(!controller.signal.aborted)report(e.message||"未能启动自动制作，请重试。");
    }finally{creating.current=null;wait(false);}
  }
  async function submit(brief=goal,model){
    if(locked||brief.length>6000)return;
    decide(null);
    wait(true);report("");
    try{
      let plan;
      if(canCreateImage(brief)&&!options.uploadsOnly&&assets.every(a=>a.kind==="image")){
        const {task}=pictureOrder({goal:brief,prompt:artworkText(brief)||brief,assets,options,context,model});
        task.policy.allowCustom=!!options.allowCustom;
        task.title=task.title.replace(/ · 对话生图$/," · 生图方案");
        // File consent belongs to the plan's own review screen.
        delete task.steps[0].allowUpload;
        plan=task;
      }else plan=planGoal(brief,assets,options);
      if(plan.questions.length){report([...new Set(plan.questions)].join(" "));return;}
      clearTimeout(draftTimer.current);
      await onPlan(plan);
    }catch(e){offerChoices(e,"plan",brief,"",model);}finally{wait(false);}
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
  const pictures=useAgentPictures({owner,session,onNavigate,context,authHeaders,onAccountRefresh,onOpenTask,
    automatic,assets,options,add,report,locked,startProduction});
  function renderComposer(chat){
    const blocked=locked||chat.busy||Boolean(chat.pending)||chat.reading||chat.waiting;
    const talking=chat.turns.length>0;
    const reading=talking&&folded;
    const pictureChat=!!chat.turns.at(-1)?.agentCard;
    const still=stillOnly(goal)||pictureChat&&!goal.trim();
    function fillGoal(value){
      fold(false);showTools(null);
      patch({goal:value});
      report("");
      requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(value.length,value.length);});
    }
    const turn=chat.turns.at(-1)?.rid;
    const toolsOpen=talking&&!reading&&toolTurn===turn;
    const planning=<>
      {!still&&<ShotFilmOptions {...{goal,assets,options,automatic}} disabled={blocked} change={film=>{option("film",film);report("");}}/>}
      {!automatic&&(!pictureChat||goal.trim())&&<div className="pa-start" data-agent="plan">
        <div><strong>本机规划 · 0 积分</strong><small>{chat.hasChatFiles?"搭建只用文字和制作附件。要使用对话里的图片，先点「选用对话附件」。":goal.length>6000?"可以搭建画布或继续对话。查看方案前，请把要求精简到 6000 字符以内。":chat.buildingCanvas?"可先改每个镜头，再核对模型和费用。":still?"也可以直接发送，确认后在对话里收图。":"搭画布可先改节点，查看方案可安排完整制作"}</small></div>
        <span className="pa-plan-actions">
          <button type="button" data-agent="build-canvas" className="pa-build-canvas" disabled={!goal.trim()||blocked}
            title="用文字和制作附件搭建可编辑的画布，不会自动生成" onClick={()=>buildCanvas()}>
            <Workflow size={16}/>{chat.hasChatFiles&&!assets.length?"只用文字搭建":"搭建画布"}
          </button>
          <button type="button" className="pa-plan-button" disabled={!goal.trim()||blocked||goal.length>6000} onClick={options.film?.mode==="ai"&&!still?()=>startProduction(chat):()=>submit()}>查看方案<ArrowRight size={16}/></button>
        </span>
      </div>}
    </>;
    const preferences=<>
    <details className="pa-prefs">
      <summary>制作偏好</summary>
      <div className="pf-row">
        <label><input type="checkbox" disabled={locked} checked={!!options.uploadsOnly} onChange={e=>option("uploadsOnly",e.target.checked)}/> 只用提供的素材</label>
        <label><input type="checkbox" disabled={locked||automatic} checked={!!options.allowCustom} onChange={e=>option("allowCustom",e.target.checked)}/> 允许选用自带 Key</label>
      </div>
      <small>{automatic?"完全访问仅使用平台服务。":"制作方案和画布生成都需你确认后才会执行。自带 Key 由服务商计费。"}</small>
    </details>
    {!pictureChat&&<div className="pa-samples" role="group" aria-label="预设提示词"><span><BookOpen size={15}/> 预设提示词</span>
      {samples.map(([label,text])=><button key={label} type="button" disabled={blocked} onClick={()=>{showTools(null);patch({goal:text,options:{...options,film:undefined}});report("");input.current?.focus();}}>{label}</button>)}
    </div>}
    </>;
    const tools=talking&&<button type="button" className="pa-toggle-tools" aria-expanded={toolsOpen}
      title="搭建画布、查看方案与制作偏好" aria-controls="pa-conversation-tools"
      onClick={()=>showTools(toolsOpen?null:turn)}>
      <Settings2 size={15}/>制作工具<ChevronDown size={13}/>
    </button>;
    return <div className={"pa-create"+(talking?" has-conversation":"")+(pictureChat?" pa-picture-chat":"")+(reading?" pa-reading":"")}>
    {!talking&&<div className="pa-intro"><h2>这次想做什么？</h2>
      <p>{automatic?"说说你想做什么，缺少关键信息时我会先问你。":"文字、图片、影片或互动作品，确认后就能在这里看到成果。"}</p>
    </div>}
    <AgentConversation chat={chat} locked={locked} goal={goal} onUse={fillGoal} onCanvas={buildCanvas}
      serviceHost={serviceHost}/>
    {question&&<div className="pa-login-question" role="group" aria-label="登录前的问题">
      <span>登录前的问题还在。只带入文字，不会自动发送。</span>
      <button type="button" onClick={()=>keepQuestion("")}>忽略</button>
      <button type="button" disabled={blocked||!!(goal.trim()&&goal.length+question.length+1>6000)}
        onClick={()=>{fillGoal(goal.trim()?goal+"\n"+question:question);keepQuestion("");}}>
        {goal.trim()?"追加问题":"带入问题"}
      </button>
    </div>}
    {talking&&<div className="pa-dock-handle">
      <button type="button" className="pa-fold" aria-controls="pa-compose-area" aria-expanded={!reading}
        aria-label={reading?"展开输入区":"收起输入区"}
        title={reading?(goal.trim()?"展开输入区 · 已保留草稿":"展开输入区"):"收起输入区"}
        onClick={()=>{
          fold(!reading);showTools(null);
          if(reading)requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
        }}>
        <svg aria-hidden="true" width="36" height="12" viewBox="0 0 36 12" fill="none">
          <path d="M2 2.5L18 9.5L34 2.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {reading&&chat.stopReply&&<button className="pa-fold-stop" type="button" onClick={chat.stopReply}><Square size={13}/>停止生成</button>}
    </div>}
    {talking&&<section id="pa-conversation-tools" aria-label="制作工具" hidden={!toolsOpen}
      onKeyDown={e=>{
        if(e.key==="Escape"&&!e.defaultPrevented){
          showTools(null);input.current?.focus({preventScroll:true});
        }
      }}>
      {planning}
      {preferences}
    </section>}
    <div id="pa-compose-area" hidden={reading}>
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
      <AgentChatInput chat={chat} signedIn={signedIn} tools={tools}/>
      <ConfirmedDraft disabled={blocked} onInsert={text=>{enable(false);fillGoal(goal?goal+"\n"+text:text);}}/>
      {assets.length>0&&<div className="pa-chips">{assets.map(item=><span key={item.id}>
        <Paperclip size={14}/>{item.importName?item.importName+" · 工程副本":item.name} {item.link?.number&&"V"+item.link.number}
        <button type="button" disabled={locked} aria-label={"移除 "+(item.importName||item.name)} onClick={()=>patch({assets:assets.filter(a=>a.id!==item.id)})}><X size={13}/></button></span>)}</div>}
      <input type="file" ref={files} disabled={blocked} multiple hidden aria-label="添加任务附件" onChange={e=>{const items=Array.from(e.target.files);e.target.value="";void add(items);}}/>
      {(next||!ready)&&<small role="status">{next?"正在读取 "+next.items.length+" 个文件…":"正在读取本机草稿…"}</small>}
      {!talking&&planning}
      {!automatic&&error&&decision&&decision.input===goal&&<div className="pa-plan-question"><p role="status">{error}</p><OrderChoices choice={decision.choice} disabled={blocked} select={chooseOption}/></div>}
      {error&&(!decision||decision.input!==goal)&&<div role="alert">{error} {error.includes("澄音")&&<button onClick={sample}>使用示例耳机</button>}</div>}
    </section>
    {!talking&&preferences}
    </div>
  </div>;
  }
  return <ChatWorkspace {...{owner,signedIn,admin,authHeaders,onAccountRefresh}} onLogin={login} agent={{
    historyKey:"posterflow.agent-chat.v1:"+owner,context:discussionContext(goal),
    automatic,route:pictures.route,renderOrder:pictures.renderOrder,preparing:pictures.preparing,cancelPreparation:pictures.cancel,
    queueScope:JSON.stringify([owner,automatic,options,assets.map(f=>[f.id,f.hash])]),
    renderToolbar:props=><AgentToolbar {...props} goal={goal} production={()=>files.current.click()}
      pickers={dismiss=><Pickers owner={owner} busy={props.blocked}
        add={(items,source)=>{add(items,source);dismiss();}}/>}
      access={{automatic,change:value=>{enable(value);report("");},budget:options.budget,
        setBudget:budget=>{option("budget",budget);report("");}}}/>,
    hasProductionFiles:assets.length>0,localAction:!automatic&&canvasCommand(goal)?()=>buildCanvas():null,
    input,locked,inputId:"pa-goal",describedBy:"pa-chat-cost",
    placeholder:draft.threadId?"继续聊聊，或写下制作要求…":"比如「画一只坐在云上钓星星的小猫，水彩插画，3:4 竖版」",
    copyFiles:items=>{checkAssets([...assets,...items]);add(items,{origin:"对话附件"});},
    draft:goal,onDraft:value=>{decide(null);patch({goal:value});report("");},
    threadId:draft.threadId,selectThread:(threadId,keep=false)=>{if(!keep){fold(false);showTools(null);enable(false);pictures.reset();}patch({threadId});},renderComposer,
  }}/>;
}
