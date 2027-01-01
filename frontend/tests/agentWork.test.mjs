import test from "node:test";
import assert from "node:assert/strict";
import {workRequest,discussionOnly,requiresRights} from "../src/lib/agent/workIntent.js";
import {attachSource} from "../src/lib/agent/workSource.js";
import {workGraph} from "../src/lib/agent/workGraph.js";
import {sectionRequest} from "../src/lib/agent/workSections.js";
import {orderLines} from "../src/lib/agent/workDocuments.js";
import {previewAmount,previewDeck} from "../src/lib/agent/officePreview.js";
import {recallOrder,taskFacts,withTaskFacts} from "../src/lib/agent/orderMemory.js";
import {prepareWork} from "../src/lib/agent/workOrder.js";
import {workReceipts,deliverWork,workLookup,queryWork,filmReview} from "../src/lib/agent/workDelivery.js";

const ask=(text,previous)=>workRequest({text,previous});

test("incomplete requests, options and hesitation cannot authorize a production",()=>{
  for(const text of ["帮我做个短片","来一首歌","做个小游戏","做个3D模型","制作一份演示文稿","做一份报表","做个宣传片",
    "请帮忙生成一条5秒横屏视频，先不要配音","帮我生成5秒的视频，没有配音，没有字幕","用 Seedance 2.6 生成 5 秒 720p 的视频",
    "帮我生成两张海报和一份PPT"])assert.ok(ask(text)?.question,text);
  const pending=ask("先只要5秒，不需要字幕",ask("帮我做一个视频"));
  assert.equal(pending.kind,"video");
  assert.ok(pending.awaiting);
  for(const text of ["先不着急","我再考虑一下","让我先想一下","等下再说","嗯嗯","知道了","好的"])
    assert.ok(ask(text,pending)?.repeat,text);
  for(const text of ["取消","算了","不做了"])assert.ok(ask(text,pending)?.cancel,text);
  const ok=ask("猫",pending);
  assert.equal(ok.kind,"video");
  assert.match(ok.goal,/5秒，不需要字幕\n猫$/);
  assert.equal(ok.question,undefined);
  assert.equal(ask("确认生成",pending),null);
  assert.ok(ask("确认生成",{...ok,offer:true}).confirm);
  assert.equal(ask("做一个2048游戏").question,undefined);
  assert.equal(ask("随便做个游戏，你决定").question,undefined);
});

test("questions, navigation, payload and dependent types do not add unrelated orders",()=>{
  for(const text of ["为什么视频要这么多积分？","先不要生成海报，我想讨论方案","帮我写一份游戏提示词","可以直接发布我的视频吗？",
    "帮我把PPT发给老师","打开游戏创作","你好","帮我分析一下这段视频"])assert.equal(ask(text),null,text);
  assert.ok(discussionOnly("不要直接制作视频，先聊聊"));
  assert.equal(sectionRequest("打开游戏创作"),"game");
  assert.equal(sectionRequest("打开游戏创作并制作游戏"),"");
  assert.equal(sectionRequest("打开我的电脑"),"");
  for(const text of ["请朗读「可以先不生成视频吗？」","朗读以下台词：“请生成一张海报。”"]){
    const steps=workGraph(ask(text)).steps;
    assert.deepEqual(steps.map(s=>s.tool),["speech"]);
    assert.equal(steps[0].params.prompt,text.match(/[「“]([^」”]+)/)[1]);
  }
  assert.equal(ask("只用本机把「生成游戏」原样导出 Word 文档").kind,"document");
  assert.equal(ask("帮我做个3D接星星游戏").kind,"game");
  assert.equal(ask("帮我做个PPT，主题是介绍游戏和视频的发展").kind,"slides");
  assert.equal(ask("帮我做一个3D星球和一个小游戏").kind,"bundle");
  for(const t of ["personalVoice","inspo","adapt","dub","soundReference"])assert.ok(requiresRights(t));
});

test("follow-up references are limited to compatible results in the conversation",()=>{
  const cards=[{taskId:"a"},{work:true,taskId:"v",kind:"video",outputs:["video","frame"]},
    {work:true,taskId:"m",kind:"music",outputs:["audio"]}].map(agentCard=>({agentCard}));
  const source=(text,kind,history=cards)=>{
    const job={kind};
    attachSource(job,text,history,[]);
    return job;
  };
  assert.equal(source("把刚才的海报做成视频","video").picture,"a");
  assert.equal(source("把刚才的海报做成视频","video",[]).missingSource,true);
  assert.equal(source("新做一段文生视频","video").picture,undefined);
  assert.deepEqual(source("截取上一条视频最后一帧","utility").source,{id:"v",type:"video"});
  assert.deepEqual(source("把刚才的歌转为 wav","utility").source,{id:"m",type:"audio"});
  assert.equal(source("把刚才的 PPT 改一下","slides").missingSource,true);
});

test("local quotes use all rows or none, compute exact cents and never evaluate sheet code",async()=>{
  const text="帮我做个 Excel 报价表，星星单价9.50元 数量12；月亮单价4元 数量10";
  const order=await prepareWork(ask(text),{});
  const step=order.task.steps.at(-1);
  assert.equal(step.tool,"table");
  assert.equal(step.params.title,"报价表");
  assert.equal(order.task.policy.budget,0);
  assert.deepEqual(step.params.order,[["星星",9.5,12],["月亮",4,10]]);
  assert.deepEqual(orderLines(text+"；云朵单价10元"),[]);
  const data=[[],["星星",0.29,30,"8.70"],["月亮",4,10,"40.00"]];
  assert.equal(previewAmount(data,2,3,"B2*C2"),"8.70");
  assert.equal(previewAmount(data,4,3,"SUM(D2:D3)"),"48.70");
  data[2][3]="400.00";
  assert.equal(previewAmount(data,4,3,"SUM(D2:D3)"),"=SUM(D2:D3)");
  for(const formula of ["B2*C1","SUM(D2:D4)","HYPERLINK(A1)","1+1","NOW()"])
    assert.equal(previewAmount(data,2,3,formula),"="+formula);
  assert.equal(previewAmount([[],["x","2+2",1]],2,3,"B2*C2"),"=B2*C2");
});

test("slide previews reject external media and unsupported elements",()=>{
  const slide=e=>previewDeck({slides:[{elements:[{x:0,y:0,w:24,h:20,...e}]}]});
  for(const e of [{type:"image",src:"https://invalid.invalid/test"},{type:"image",src:"data:image/svg+xml;base64,AA=="},
    {type:"script"},{type:"text",text:"hi",x:Infinity}])assert.equal(slide(e),null);
  const item=slide({type:"text",text:"标题",align:"bad",color:"url()",fontSize:220})[0].elements[0];
  assert.equal(item.text,"标题");
  assert.equal(item.color,undefined);
  assert.equal(item.align,"left");
  assert.equal(item.fontSize,180);
});

const owner="test-only";
const picture={agentCard:{taskId:"t1"}};
const receipt=(id,tool,kind,units,prompt)=>({id,tool,status:"done",dispatched:true,rid:"r"+id,
  receipt:{rid:"r"+id,status:"completed",units},params:{prompt},outputs:[{kind,taskId:"t1",stepId:id}]});
const photo=()=>({owner,id:"t1",status:"completed",spent:10000,steps:[receipt("p","generate","image",10000,"日落 云朵")]});

test("recall uses matching output and provider evidence, never plans or a different account",async()=>{
  const task=photo();
  const fact=async(row)=>taskFacts(owner,picture,async()=>row);
  assert.equal((await fact(task)).prompt,"日落 云朵");
  assert.equal((await fact(task)).completed,true);
  for(const row of [{...task,owner:"other"},{...task,id:"t0"},{...task,archiveOnly:true}])assert.equal(await fact(row),null);
  for(const edit of [s=>{s.receipt.rid="wrong";},s=>{s.receipt.status="failed";},s=>{s.outputs=[];},
    s=>{s.outputs[0].stepId="x";},s=>{s.outputs[0].taskId="x";},s=>{s.status="paused";}]){
    const row=photo();
    edit(row.steps[0]);
    assert.equal(workReceipts(row).complete,false);
    assert.equal((await fact(row)).completed,false);
    assert.equal((await fact(row)).prompt,"");
  }
  task.steps[0].params.prompt+=" https://invalid.invalid/temporary data:payload";
  const turns=await withTaskFacts(owner,[picture],async()=>task);
  assert.match(turns[0].reply,/日落 云朵/);
  assert.doesNotMatch(turns[0].reply,/invalid|payload/);
  assert.equal(picture.reply,undefined);
});

test("a question about one item in a bundle cannot misattribute all costs or the other prompt",async()=>{
  const task=photo();
  task.steps.push(receipt("d","pptCompose","pptx",2350,"星空课程"),receipt("p2","generate","image",10000,"银河"));
  task.spent=22350;
  const turns=[{agentCard:{work:true,kind:"bundle",taskId:"t1",outputs:["image","pptx"]}}];
  async function answer(text){
    const result=recallOrder(owner,{turns,text},async()=>task);
    let message=result?.local;
    await result?.finish?.({update:({reply})=>{message=reply;}});
    return message;
  }
  assert.match(await answer("刚才的PPT用了多少积分？"),/该项已结算 0.235 积分/);
  assert.match(await answer("刚才的海报用了多少积分？"),/该项已结算 2 积分/);
  assert.match(await answer("这次花了多少积分？"),/已结算 2.235 积分/);
  const text=await answer("刚才的 PPT 用的是什么提示词？");
  assert.match(text,/星空课程/);
  assert.doesNotMatch(text,/银河/);
  assert.match(await answer("刚才的视频用了多少积分？"),/没有找到/);
  assert.equal(await answer("帮我写一段视频的提示词"),undefined);
});

const connection=()=>({owner,session:{user:{id:owner}},control:new AbortController(),link:()=>{}});
const prepare=()=>prepareWork(ask("帮我做个 Excel 报价表，橙子单价8元，数量20个"),{});
test("submit only a verified first revision, link once before execution, stop on stale settings or abort",async()=>{
  const calls=[];
  const save=async(o,t)=>({...t,owner:o,revision:1});
  const services={save,execute:async(o,t,options)=>{
    assert.equal(o,owner);
    assert.equal(options.context.billingMode,"platform");
    calls.push("run");return {...t,status:"completed"};
  },archive:async()=>calls.push("archived")};
  const original=await prepare();
  await deliverWork(original,{...connection(),link:id=>{assert.equal(id,original.task.id);calls.push("link");}},services);
  assert.deepEqual(calls,["link","run","archived"]);
  const changed=await prepare();
  changed.task.steps.at(-1).params.order[0][2]=3;
  await assert.rejects(deliverWork(changed,connection(),services),/变化/);
  await assert.rejects(deliverWork(original,{...connection(),owner:"other"},services),/登录/);
  await assert.rejects(deliverWork(original,connection(),{...services,save:async(o,t)=>({...await save(o,t),revision:2})}),/变化/);
  for(const early of [false,true]){
    const conn=connection();
    if(early)conn.control.abort();
    await assert.rejects(deliverWork(original,conn,{...services,save:async(o,t)=>{
      assert.equal(early,false);conn.control.abort();return save(o,t);
    }}),{name:"AbortError"});
  }
  assert.equal(calls.length,3);
});

test("recovery is query-only and limited to the original accepted request",async()=>{
  const row={id:"job",owner,approved:true,steps:[{status:"paused",dispatched:true,source:"platform",rid:"r",deps:[]}]};
  assert.equal(workLookup(row),"r");
  assert.equal(filmReview(row),null);
  let queries=0;
  const execute=async(o,t,opts)=>{
    assert.ok(opts.queryOnly);assert.equal(opts.workLookup,"r");queries++;
  };
  async function query(rid,read){
    const conn=connection();
    return queryWork(conn,"job",rid,conn.control,{read:async()=>read?read(conn):row,execute});
  }
  await query("r");
  await assert.rejects(query("unexpected"),/原任务/);
  await assert.rejects(query("r",()=>({...row,owner:"other"})),/原任务/);
  await assert.rejects(query("r",c=>{c.control.abort();return row;}),{name:"AbortError"});
  row.steps[0].receipt={status:"failed"};
  assert.equal(workLookup(row),"");
  await assert.rejects(query("r"),/原任务/);
  assert.equal(queries,1);
});
