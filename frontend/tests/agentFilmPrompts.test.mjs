import assert from "node:assert/strict";
import {test} from "node:test";
import {chatTool} from "../src/lib/agent/chatService.js";
import {readOriginal} from "../src/lib/agent/original.js";
import {mediaOptions,mediaTool} from "../src/lib/agent/mediaService.js";
import {videoParams,videoReferences,videoSupports} from "../src/lib/agent/videoModes.js";
import {soundTool} from "../src/lib/agent/soundService.js";
import {filmScriptHint,parseFilmScript,formatFilmScript,filmMediaPrompt,filmNarration} from "../src/lib/agent/filmPrompts.js";
import {canvasGenerationQuoteDetails,canvasModelOptions} from "../src/lib/creationCanvasGeneration.js";
import {KLING45} from "../src/lib/kling45.js";
import {MUSE_VIDEO} from "../src/lib/museVideo.js";
import {FLUX3} from "../src/lib/flux3.js";
import {digest} from "../src/lib/motion/store.js";

const film={filmCount:2,seconds:13,ratio:"9:16",filmVoice:true,filmCaptions:true};
const board={style:"蓝衣少年，暖色自然光",shots:[
  {title:"出发",description:"站台上，少年挥手告别",camera:"远景，平移",narration:"清晨，出发。"},
  {title:"抵达",description:"少年踏上海滩",camera:"低机位，缓慢推近",narration:"听，海的声音。"},
]};
const images=[1,2].map(n=>new File(["png"],n+".png",{type:"image/png"}));
const forbidden=()=>assert.fail("unexpected input");
function context(tool,model){
  const split={id:"writer",tool:"split",params:film,deps:[]};
  const picture={id:"frame",tool:"generate",params:{...film,filmShot:2},deps:[split.id]};
  const step={id:"step",rid:"original",tool,model,refs:[],note:"",source:"platform",limit:1000000,
    params:tool==="split"?{...film}:{...film,filmShot:2},deps:tool==="split"?[]:tool==="animate"?["writer","frame"]:["writer"]};
  const refs=[{taskId:"task",stepId:"writer",kind:"shots"},...tool==="animate"?images.map(()=>({taskId:"task",stepId:"frame",kind:"image"})):[]];
  return {step,refs,context:{authenticated:true},signal:new AbortController().signal,report(){},
    task:{goal:"一场旅行，整体描述",steps:[split,picture,step],id:"task",version:1,policy:{}},
    readText:forbidden,files:async kind=>kind==="image"&&tool==="animate"?images:[],
    data:async kind=>{assert.equal(kind,"shots");return board;}};
}

test("film script request contains the brief, refinements and timing, keeping the ordinary split format intact",async t=>{
  const ctx=context("split","writer");
  ctx.readText=async()=>"附件片段";
  ctx.step.params.prompt="主角穿蓝衣";
  ctx.step.note="清晨启程";
  const messages=[];
  t.mock.method(globalThis,"fetch",async(url,{body})=>{
    messages.push(JSON.parse(body).messages[0].content);
    return Response.json({status:"succeeded",reply:JSON.stringify(board)});
  });
  const [file]=await chatTool(ctx);
  assert.equal(file.kind,"shots");
  assert.deepEqual(JSON.parse(await file.blob.text()),board);
  for(const term of ["整体描述","附件片段","主角穿蓝衣","清晨启程","13 秒","9:16","2 个镜头","26 字","narration"])
    assert.ok(messages[0].includes(term),term);
  assert.match(formatFilmScript(board),/蓝衣少年[\s\S]*镜头 02[\s\S]*少年踏上海滩[\s\S]*海的声音/);
  ctx.step={...ctx.step,params:{}};
  ctx.submitting=false;
  const [regular]=await chatTool(ctx);
  assert.equal(JSON.parse(await regular.blob.text()).shots[0].narration,undefined);
  assert.doesNotMatch(messages[1],/narration/);
});

test("only an exact, complete script can be consumed, including captions without narration",()=>{
  const bad=patch=>({...board,shots:[board.shots[0],{...board.shots[1],...patch}]});
  for(const value of [null,{...board,style:" "},{...board,tool:"generate"},{...board,shots:board.shots.slice(1)},
    bad({description:""}),bad({camera:null}),bad({title:[]}),bad({narration:" "}),bad({narration:"字".repeat(27)}),bad({url:"x"})])
    assert.throws(()=>parseFilmScript(value,film),/剧本/);
  const captions={...film,filmVoice:false};
  assert.match(filmScriptHint(captions),/上屏的字幕/);
  assert.throws(()=>parseFilmScript(bad({narration:""}),captions),/第 2 镜/);
  const silent={...captions,filmCaptions:false};
  assert.throws(()=>parseFilmScript(board,silent),/留空/);
  const noText={...board,shots:board.shots.map(s=>({...s,narration:""}))};
  assert.deepEqual(parseFilmScript(noText,silent),noText);
  assert.throws(()=>filmScriptHint({...film,filmCount:0}),/镜头数/);
});

test("each request contains just its shot, the style, and local revisions",async()=>{
  for(const tool of ["generate","reference","animate"]){
    const ctx=context(tool);
    ctx.step.params.prompt="保持背景干净";
    ctx.step.note="改成俯拍";
    const prompt=await filmMediaPrompt(ctx);
    assert.match(prompt,/蓝衣少年[\s\S]*海滩[\s\S]*缓慢推近[\s\S]*背景干净[\s\S]*俯拍/);
    assert.doesNotMatch(prompt,/挥手|清晨|海的声音|整体描述/);
  }
  const foreign=context("animate");
  foreign.task.steps[1].params.filmShot=1;
  await assert.rejects(filmMediaPrompt(foreign),/分镜图/);
  for(const change of [c=>c.step.deps=[],c=>c.step.params.filmShot=3,c=>c.refs.push({kind:"shots",stepId:"other"}),
    c=>c.refs[0].taskId="other",c=>c.task.steps[0].params={...film,seconds:5},c=>c.data=async()=>null]){
    const ctx=context("speech");
    change(ctx);
    await assert.rejects(filmNarration(ctx),/剧本/);
  }
});

test("quote and dispatch share model controls, frame roles, and explicit user overrides",async()=>{
  const ctx=context("animate","seedance-2-6");
  const refs=await videoReferences(ctx);
  assert.deepEqual(refs.map(r=>r.name),["1.png"]);
  const inputs=images.map(()=>({kind:"image"}));
  const selected=mediaOptions(ctx.step,{},inputs);
  assert.equal(selected.options.referenceInfo.length,1);
  assert.equal(selected.settings.params.duration,7);
  assert.equal(selected.settings.params.return_last_frame,false);
  assert.equal(selected.settings.params.generate_audio,false);
  assert.equal(selected.controls.find(c=>c.key==="size").effectiveValue,"adaptive");
  assert.deepEqual(selected.quote,canvasGenerationQuoteDetails({...selected.options,referenceInfo:refs}));
  const image=context("generate","gpt-image-2.6-flare").step;
  assert.equal(mediaOptions(image,{},[]).settings.params.size,"portrait_9_16");
  image.params.settings={size:"square_1_1"};
  assert.equal(mediaOptions(image,{},[]).settings.params.size,"square_1_1");
  ctx.step.model="flux-3-video";
  ctx.step.params.seconds=4;
  const flux=mediaOptions(ctx.step,{},refs).settings.params;
  assert.deepEqual([flux.duration,flux.aspect_ratio,flux.audio],[5,"9:16",false]);
  ctx.step.params.settings={duration:9,aspect_ratio:"4:3",audio:true};
  const custom=mediaOptions(ctx.step,{},refs).settings.params;
  assert.deepEqual([custom.duration,custom.aspect_ratio,custom.audio],[9,"4:3",true]);
  ctx.step.params={};
  assert.equal((await videoReferences(ctx)).length,2);
});

test("every supported video adapter receives the first frame, and Kling preserves both ends in order",async t=>{
  const sent=[];
  const dimensions={width:720,height:1280};
  globalThis.createImageBitmap=async()=>({...dimensions,close(){}});
  t.after(()=>{delete globalThis.createImageBitmap;});
  t.mock.method(globalThis,"fetch",async(url,{method,body})=>{
    if(method==="PUT")return new Response();
    const data=JSON.parse(body);
    if(url.endsWith("/references/uploads"))return Response.json({
      signed_url:"https://example.invalid/storage/v1/object/upload/sign/test",upload_ticket:data.filename,content_type:"image/png",
    });
    if(url.endsWith("/references/complete"))return Response.json({
      reference:{id:data.upload_ticket,receipt:data.upload_ticket,kind:"image",size:3,...dimensions},
    });
    assert.ok(url.endsWith("/generations"));
    sent.push(data);
    return Response.json({job:{status:"failed",failure_reason:"测试结束"}});
  });
  for(const {value:model} of canvasModelOptions("video")){
    const ctx=context("animate",model);
    ctx.step.limit=100000000;
    assert.ok(videoSupports("animate",model),model);
    await assert.rejects(mediaTool({...ctx,queryOnly:true}),/测试结束/,model);
    const {parameters,references}=sent.pop();
    assert.equal(parameters.model,model);
    assert.match(parameters.prompt,/海滩/);
    assert.doesNotMatch(parameters.prompt,/站台/);
    const labeled=model!==MUSE_VIDEO&&model!==FLUX3;
    assert.deepEqual(references,[{receipt:"1.png",...labeled&&{role:"first_frame"}}],model);
    if(model===MUSE_VIDEO)assert.equal(parameters.generation_type,"frame");
    assert.equal(videoSupports("ends",model),labeled);
  }
  const ends=context("ends",KLING45);
  ends.step.params={};
  ends.files=async()=>images;
  await assert.rejects(mediaTool({...ends,queryOnly:true}),/测试结束/);
  assert.deepEqual(sent[0].references,[{receipt:"1.png",role:"first_frame"},{receipt:"2.png",role:"last_frame"}]);
});

test("incompatible image roles are rejected before dispatch, ordinary Muse references keep their purpose",()=>{
  const picture={kind:"image"};
  const refs=[picture,picture];
  for(const model of [MUSE_VIDEO,FLUX3])assert.throws(()=>videoParams({tool:"ends",model,params:{}}),/首尾帧/);
  for(const [model,settings] of [["seedance-2-6",{imageMode:"reference"}],["happywan",{imageMode:"last_frame"}],
    [MUSE_VIDEO,{generation_type:"reference"}]]){
    const {step}=context("animate",model);
    step.params.settings=settings;
    assert.throws(()=>mediaOptions(step,{},refs),/首帧/);
  }
  const step={tool:"videoReference",params:{},source:"platform",model:MUSE_VIDEO};
  assert.equal(mediaOptions(step,{},refs).settings.params.generation_type,"reference");
  assert.throws(()=>videoParams(step,[{kind:"video"}]),/仅支持图片/);
  for(const model of [KLING45,FLUX3])assert.throws(()=>videoParams({...step,model},refs));
});

test("image service submits the selected shot and model size, without leaking the full script",async t=>{
  const ctx={...context("generate","gpt-image-2.6-flare"),queryOnly:true};
  globalThis.window=new EventTarget();
  t.after(()=>{delete globalThis.window;});
  const sent=[];
  t.mock.method(globalThis,"fetch",async(url,{body})=>{
    sent.push(JSON.parse(body));
    return Response.json({code:"INVALID_INPUT",generation_submitted:false,error:"测试结束"},{status:400});
  });
  await assert.rejects(mediaTool(ctx),/测试结束/);
  assert.equal(sent.length,1);
  assert.equal(sent[0].size,"portrait_9_16");
  assert.match(sent[0].prompt,/海滩/);
  assert.doesNotMatch(sent[0].prompt,/挥手|整体描述/);
});

test("the three voice modes quote and send only their line with manual overrides and authorization",async t=>{
  const quoted=[],sent=[];
  const voice={id:"voice-demo",status:"active",reference:"file://voice-demo"};
  t.mock.method(globalThis,"fetch",async(url,{body})=>{
    if(url.endsWith("/config"))return Response.json({platform_configured:true,tts_configured:true,tts_voices:[{id:"test"}]});
    if(url.includes("/voices?"))return Response.json({voices:[voice]});
    if(url.endsWith("/quote")){
      quoted.push(JSON.parse(body).parameters);
      return Response.json({quote:{reserved_credits:0.1}});
    }
    assert.ok(url.endsWith("/generations"));
    sent.push(JSON.parse(body));
    return Response.json({error:"测试结束"},{status:400});
  });
  for(const tool of ["speech","voice","personalVoice"]){
    const ctx=context(tool,tool==="speech"?"doubao-seed-tts-3.0":"seed-audio-1.5");
    if(tool==="speech")Object.assign(ctx.step.params,{voice:"test",speed:1.25});
    if(tool!=="speech")ctx.step.note="改用这句";
    if(tool==="personalVoice")Object.assign(ctx.step.params,{prompt:"出发吧",voiceGrant:await digest(voice.reference),rights:true});
    await assert.rejects(soundTool(ctx),/测试结束/);
  }
  assert.deepEqual(quoted.map(v=>v.prompt),["听，海的声音。","改用这句","出发吧"]);
  assert.deepEqual(sent.map(v=>v.parameters),quoted);
  assert.equal(sent[0].parameters.speed,1.25);
  assert.equal(sent[0].expected_reserved_credits,0.1);
  assert.deepEqual(sent[2].parameters.audio_urls,[voice.reference]);
  const costly=context("voice","seed-audio-1.5");
  costly.step.limit=500;
  await assert.rejects(soundTool(costly),/超过本步上限/);
  assert.equal(sent.length,3);
});

test("recovery reads the original order only and never regenerates script, image inputs or voice",async t=>{
  const requests=[];
  t.mock.method(globalThis,"fetch",async(url,{method,body})=>{
    requests.push([url,method,!!body]);
    if(url.includes("/chat/"))return Response.json({status:"succeeded",reply:JSON.stringify(board)});
    return Response.json({error:"测试结束"},{status:400});
  });
  const query=(tool,model)=>({...context(tool,model),querying:true,queryOnly:true,data:forbidden,files:forbidden,readText:forbidden,refs:[]});
  const [result]=await chatTool(query("split","writer"));
  assert.deepEqual(JSON.parse(await result.blob.text()),board);
  await assert.rejects(soundTool(query("speech","doubao-seed-tts-3.0")));
  await assert.rejects(mediaTool(query("animate","seedance-2-6")));
  assert.deepEqual(requests.map(([url])=>url),["/api/chat/requests/original","/api/seed-audio/tasks/original","/api/video/tasks/original"]);
  assert.ok(requests.every(([,method,body])=>method==="GET"&&!body));
});

test("remote readOriginal restores the original shot bytes with no plan parameters and still checks the digest",async t=>{
  let reply;
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(init.method,"GET");
    assert.equal(url,"/api/chat/requests/original");
    return Response.json({status:"succeeded",reply:JSON.stringify(reply)});
  });
  const owner="author",props={owner,session:{user:{id:owner}}};
  const recover=async(value,params)=>{
    const ctx=context("split","writer");
    ctx.step.params=params;
    reply=value;
    const [original]=await chatTool({...ctx,querying:true});
    const saved={kind:original.kind,size:original.blob.size,hash:await digest(original.blob)};
    const step={tool:"split",rid:ctx.step.rid,source:"platform",sent:true,outputs:[saved],receipt:{status:"completed"}};
    const read=()=>readOriginal(props,{steps:[step]},step,ctx.signal);
    const {files:[file]}=await read();
    assert.equal(await file.blob.text(),await original.blob.text());
    assert.equal(file.name,original.name);
    return read;
  };
  const read=await recover(board,film);
  reply={...board,style:board.style.replace("蓝","白")};
  await assert.rejects(read(),/版本不一致/);
  reply={...board,shots:[board.shots[0],{...board.shots[1],narration:""}]};
  await assert.rejects(read(),/第 2 镜/);
  reply={...board,style:null};
  await assert.rejects(read(),/视觉设定/);
  await recover({...board,shots:board.shots.map(s=>({...s,narration:""}))},{...film,filmVoice:false,filmCaptions:false});
  await recover({shots:[{title:"启程",camera:"全景",description:"车站"}]},{});
  // Legacy split could get extra model fields but persisted only the three standard fields.
  await recover(board,{});
});
