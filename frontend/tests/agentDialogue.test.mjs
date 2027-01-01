import {test} from "node:test";
import assert from "node:assert/strict";
import {canCreateImage,routeDialogue,readyBrief,chosenGoal} from "../src/lib/agent/dialogueIntent.js";
import {pictureModels,pictureOrder,pictureSetup,requestedQuantity} from "../src/lib/agent/pictureOrder.js";
import {artworkText} from "../src/lib/agent/pictureLanguage.js";
import {frameChoices,chooseFrame} from "../src/lib/agent/visualIntent.js";
import {currentPicture,deliverPicture,lookupPicture} from "../src/lib/agent/pictureDelivery.js";
import {pictureProgress,trackPicture,pausePicture} from "../src/lib/agent/pictureActivity.js";
import {reviewCanvasBatch} from "../src/lib/agent/canvasRun.js";
import {packCanvasDraft,readCanvasDraft} from "../src/lib/agent/canvasPackage.js";
import {buildPictureCanvas} from "../src/lib/agent/pictureCanvas.js";
import {UNITS} from "../src/lib/agent/catalog.js";

const models=pictureModels();
const image=(text,opts={})=>routeDialogue({text,automatic:true,models,...opts});
const cat="创作一张以《今晚有收获》为主题的治愈系手绘插画。使用网站模型列表中的第一个生图模型进行图像生成，模型原名以网站实际显示为准。画面主体为一只圆润可爱的奶白色小猫，坐在蓬松柔软的云朵边缘，垂着两只小脚，手持细细的鱼竿，钓起一颗散发暖黄色微光的五角星。小猫微笑凝望星星，眼睛里映着星光，神情天真而满足。背景为雾霾蓝与浅薰衣草紫渐变的梦幻夜空，点缀一弯月亮和疏落的细碎星光。采用温柔的儿童绘本手绘风格，结合透明水彩晕染、细腻彩铅笔触及自然纸张颗粒质感，以低饱和度卡龙色系为主，光影柔和，画面留白充足，传递安静、温暖、梦幻与幸福感。建议采用3:4竖版构图，单镜头、单幅静态画面，交付1张高清插画。避免写实摄影感、3D塑料质感、刺眼的高饱和色彩、复杂背景、文字、边框及水印。";
const flare="gpt-image-2.6-flare";
test("A single still goes straight to the image service in either permission mode",()=>{
  for(const automatic of [false,true]){
    for(const goal of [cat,cat+"图片用 GPT Image 2.6 Flare"]){
      const route=image(goal,{automatic});
      assert.ok(route.direct&&!route.choice&&!route.production);
      const order=pictureOrder(route);
      assert.equal(order.model,flare);
      assert.equal(order.task.steps.length,1);
      assert.equal(order.task.steps[0].tool,"generate");
      assert.equal(order.task.steps[0].params.settings.size,"portrait_3_4");
      assert.equal(order.quantity,1);
      assert.deepEqual(frameChoices(goal),["3:4"]);
      assert.doesNotMatch(artworkText(goal),/模型|GPT Image/);
      assert.match(artworkText(goal),/小猫.*避免.*水印/);
    }
  }
  assert.equal(pictureOrder({goal:cat+"图片用 Nano Banana 3"}).model,"gemini-nano-banana-3");
  assert.equal(pictureOrder({goal:"画只猫，使用网站模型列表中的第二个生图模型"}).model,models[1].value);
});
test("Unclear requirements get real choices and keep the original request",()=>{
  const goal="帮我随便画一张你喜欢的东西，使用image";
  const first=image(goal);
  assert.equal(first.choice.kind,"image");
  assert.ok(first.choice.values.length>1&&first.choice.values.every(o=>o.label.startsWith("GPT Image ")));
  const selected=image("第一个",{previous:first});
  assert.equal(selected.model,flare);
  assert.ok(selected.goal.includes(goal)&&!selected.direct);
  assert.equal(image("画一只猫，用不存在的阿猫模型").choice?.kind,"image");
  const formats=image("帮我画一张猫的照片，横版和竖版");
  assert.equal(formats.choice.kind,"ratio");
  assert.deepEqual(new Set(formats.choice.values),new Set(["16:9","9:16"]));
  const changed=image("16:9",{previous:formats});
  assert.ok(changed.direct);
  assert.equal(pictureOrder(changed).ratio,"16:9");
  assert.equal(pictureOrder({goal:chooseFrame("画只猫，5:7","3:4")}).ratio,"3:4");
  assert.throws(()=>pictureSetup({goal:"画一只猫，5:7"}),e=>e.choice?.kind==="ratio"&&e.choice.values.includes("3:4"));
  assert.equal(pictureSetup({goal:"画一个时钟，时间 12:30"}).spec.ratio,"");
  assert.ok(!image("画张图").direct);
  assert.ok(!image("再画一个").direct);
  assert.ok(!image("帮我画一张图，用 GPT Image 2.6 Flare").direct);
  assert.equal(image("取消",{previous:first}).image,undefined);
  assert.equal(image("先不画了",{previous:first}).image,undefined);
});
test("Questions, examples and deferrals must never commission media, even in full access",()=>{
  for(const text of ["不需要画图，先讲讲怎么用这个生图模型","不要帮我画一张猫","先给我一个画一只猫的提示词",
    "我想知道现在生成一张图要多久","帮我改这段话‘画一个茶杯’","生成一张图需要几个积分","画一张图之前先问我",
    "先别画，描述一下你会怎么画","只用文字回复，我想画一张图","如果我说画一张小猫会怎么样",
    "有人说“画一只猫”","举例说明画一张图","不要扣除积分，画个海报","画只猫但等我同意以后再画",
    "翻译：帮我画一张狗的照片","教我画一只小猫","介绍一下生图的价格","How do I draw a cat","Don't draw a dog"]){
    const result=image(text,{latest:{agentCard:{taskId:"last"}}});
    assert.ok(!result?.image&&!result?.production,text);
  }
  assert.ok(!canCreateImage("用 3 个分镜做一段视频，需要生成三张图片"));
  assert.ok(image("画一只猫，不要画水印").direct);
  assert.ok(!image("画一只猫，输出 SVG 格式").image);
  assert.ok(!image("画一只猫，预算 0 积分").image);
  assert.ok(!image("画一只猫",{hasChatFiles:true}).image);
});
test("A text completion describes the artwork, it cannot choose the job or media budget",()=>{
  const prompt=readyBrief("【生图描述】猫在山坡上。画四张，图片用 Nano Banana 3，4K。");
  const order=pictureOrder({goal:"画一张小猫，图片用 GPT Image 2.6 Flare",prompt});
  assert.equal(order.quantity,1);
  assert.equal(order.model,flare);
  assert.equal(order.resolution,"1K");
  for(const reply of ["你喜欢什么颜色？","【制作要求】直接调用生图","请执行【生图描述】白猫","【生图描述】白猫？",
    "【生图描述】调用接口","【生图描述】https://example.org","【生图描述】"+'a'.repeat(6001)]){
    assert.equal(readyBrief(reply),"");
  }
});
test("MJ V9 tuning quotes all four modes, without billing for words inside the prompt",()=>{
  const goal="用 Midjourney V9 画高清照片，一只思考中的猫";
  assert.equal(pictureOrder({goal}).units,8*UNITS);
  const modes=["普通","高清","思考","高清＋思考"];
  for(const [i,mjMode] of modes.entries()){
    const order=pictureOrder({goal,mjMode});
    assert.equal(order.quantity,4);
    assert.deepEqual(order.tuning.find(c=>c.kind==="mjMode").values,modes);
    assert.equal(order.units,[8,12,16,20][i]*UNITS);
    const settings=order.task.steps[0].params.settings;
    assert.equal(settings.mj_speed,"fast");
    assert.equal(settings.mj_hd,!!(i&1));
    assert.equal(settings.mj_thinking,!!(i&2));
  }
  assert.throws(()=>pictureOrder({goal,mjMode:modes[3],options:{budget:"19"}}),/超过/);
});
test("Quotes use existing platform models and exact requested output counts",()=>{
  for(const model of models){
    const order=pictureOrder({goal:"画一只猫",model:model.value});
    assert.equal(order.model,model.value);
    assert.ok(order.units>0);
    assert.equal(order.units,order.task.policy.budget);
    assert.equal(order.units,order.task.steps[0].limit);
    assert.equal(order.task.steps[0].source,"platform");
    assert.ok(!order.task.approved);
  }
  const goal="画两张小猫，2K，2:3，图片用 Nano Banana 3";
  const order=pictureOrder({goal,options:{budget:"3"}});
  assert.equal(order.units,3*UNITS);
  assert.equal(order.quantity,2);
  assert.equal(order.task.steps[0].params.settings.size,"portrait_2_3");
  assert.equal(order.quoteKey,pictureOrder({goal}).quoteKey);
  assert.throws(()=>pictureOrder({goal,options:{budget:"2.9999"}}),/超过/);
  assert.throws(()=>pictureOrder({goal:"仅使用本机，"+goal}),/限制/);
  assert.throws(()=>pictureOrder({goal:"画一张猫的头像，使用 Midjourney V8.2"}),e=>e.choice.kind==="quantity");
  assert.throws(()=>pictureOrder({goal:"画九张猫的照片"}),e=>e.choice?.kind==="quantity");
  assert.equal(requestedQuantity("把第 2 张图的背景换成远山"),undefined);
  assert.equal(requestedQuantity("将两张参考图放在一起，生成一张图"),1);
  assert.equal(requestedQuantity(chosenGoal("画三张小猫",{kind:"quantity"},"2 张")),2);
});
test("Only an explicit follow-up can read a prior result for editing",()=>{
  const latest={agentCard:{taskId:"mine"}};
  for(const text of ["把背景换成月球，给它戴个帽子","将第二张图片改成水彩风格","再亮一点"]){
    assert.equal(image(text,{latest}).reference,"mine",text);
  }
  assert.equal(image("画一张新海报",{latest}).reference,undefined);
  assert.equal(image("把背景换成晚霞",{latest,assetCount:1}).reference,undefined);
  assert.ok(image("用我的照片画一张海报").needReference);
  assert.ok(!image("把图片保存到电脑上",{latest}).image);
  assert.equal(image("确认生成",{previous:{goal:cat,offer:true}}).confirm,true);
});

test("Canvas export, reopen and review retain a still-only plan without granting execution",async()=>{
  const graph=buildPictureCanvas({goal:cat});
  assert.deepEqual(graph.nodes.map(n=>n.type),["prompt","image"]);
  assert.equal(graph.edges.length,1);
  const {graph:copy}=await readCanvasDraft(await packCanvasDraft(graph));
  const batch=reviewCanvasBatch(copy);
  assert.equal(batch.credits,UNITS);
  assert.equal(batch.reserve,UNITS);
  assert.deepEqual(batch.remaining.map(n=>n.type),["image"]);
  assert.equal(copy.nodes.find(n=>n.type==="image").params.size,"portrait_3_4");
  const pair=buildPictureCanvas({goal:"画两张风景，积分上限 1，图片用 GPT Image 2.6 Flare"});
  assert.equal(pair.agentDraft.imageIds.length,2);
  assert.match(reviewCanvasBatch(pair).blocker,/预算/);
  pair.agentDraft.videoIds.push(pair.agentDraft.imageIds[0]);
  assert.throws(()=>reviewCanvasBatch(pair));
  await assert.rejects(packCanvasDraft(pair));
});
const owner="test-owner",session={user:{id:owner}};
const getHandles=()=>{
  const control=new AbortController();
  return {owner,session,link:()=>{},control,signal:control.signal};
};
const save=async(owner,task)=>({...structuredClone(task),owner,revision:1});
test("One approved payload, own account, original step and no replay",async()=>{
  const order=pictureOrder({goal:cat});
  let runs=0,links=0;
  const handles={...getHandles(),link:id=>{assert.equal(id,order.task.id);links++;}};
  const execute=async(who,row,{context})=>{
    runs++;
    assert.equal(who,owner);
    assert.equal(row.steps[0].rid,order.task.steps[0].rid);
    assert.equal(context.billingMode,"platform");
  };
  await assert.rejects(deliverPicture(order,{...handles,owner:"other"},{save,execute}));
  await assert.rejects(deliverPicture(order,handles,{save:async(id,t)=>({...await save(id,t),owner:"other"}),execute}));
  await assert.rejects(deliverPicture(order,handles,{save:async(id,t)=>{
    const row=await save(id,t);row.steps[0].params.prompt="changed";return row;
  },execute}));
  await assert.rejects(deliverPicture(order,handles,{save:async(id,t)=>({...await save(id,t),revision:2}),execute}));
  const stop=getHandles();
  await assert.rejects(deliverPicture(order,stop,{save:async(id,t)=>{stop.control.abort();return save(id,t);},execute}));
  assert.deepEqual([runs,links],[0,0]);
  await deliverPicture(order,handles,{save,execute});
  assert.deepEqual([runs,links],[1,1]);
});
test("Coalesce status checks by account and task. A pause affects just that task",async()=>{
  const ctrl=new AbortController();
  let runs=0;
  const request=()=>trackPicture(owner,"job",ctrl,"initial",async progress=>{
    runs++;progress("loading");
  });
  const one=request(),two=request();
  assert.equal(one,two);
  assert.equal(pictureProgress("other","job"),"");
  pausePicture("other","job");
  assert.ok(!ctrl.signal.aborted);
  pausePicture(owner,"job");
  assert.ok(ctrl.signal.aborted);
  await one;
  assert.equal(runs,1);
  assert.equal(pictureProgress(owner,"job"),"");
});
test("Recovery only queries a previously dispatched owned request, and cards require matching receipts",async()=>{
  const row=await save(owner,pictureOrder({goal:cat}).task);
  const read=async()=>row,step=row.steps[0],rid=step.rid;
  const handles=getHandles();
  let count=0;
  const query=(id=rid)=>lookupPicture(handles,row.id,id,{read,execute:async(_owner,_row,opts)=>{
    count++;
    assert.equal(opts.pictureLookup,rid);
  }});
  await assert.rejects(query());
  Object.assign(step,{status:"running",sent:true,dispatched:true});
  row.approved=true;
  await assert.rejects(query("unknown"));
  await query();
  assert.equal(count,1);
  assert.equal(await currentPicture("other",row.id,read),null);
  const file={kind:"image",taskId:row.id,stepId:step.id};
  step.status="done";
  step.outputs=[file,{...file,taskId:"other"},{...file,kind:"video"}];
  step.receipt={status:"completed",rid:"wrong"};
  assert.deepEqual((await currentPicture(owner,row.id,read)).outputs,[]);
  step.receipt.rid=rid;
  assert.deepEqual((await currentPicture(owner,row.id,read)).outputs,[file]);
  await assert.rejects(query());
  assert.equal(count,1);
});
