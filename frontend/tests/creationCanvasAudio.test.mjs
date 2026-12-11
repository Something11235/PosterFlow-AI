import assert from "node:assert/strict";
import test from "node:test";
import { canvasAudioInputs, canvasAudioRecoveryMessage, canvasAudioResult, queryCanvasAudio, submitCanvasAudio } from "../src/lib/creationCanvasAudio.js";
import { canvasBatchDownloads, canvasDownloadName, canvasNodeDownloads, readCanvasDownload } from "../src/lib/creationCanvasDownloads.js";
import { canvasInputInfo, readCanvasReference } from "../src/lib/creationCanvasMedia.js";
import { connectCanvasNodes } from "../src/lib/creationCanvasProject.js";
import { buildSeedAudioRequest, defaultSeedAudio, seedAudioConnectionScope } from "../src/lib/seedAudio.js";
import { incomingNodes, initialCanvasFields } from "../src/components/creationCanvasLayout.js";

const audio = { id: "sound", title: "声音", type: "audio", audioValues: { ...defaultSeedAudio(), prompt: "脚步声" } };
const video = { id: "clip", title: "镜头", type: "video", run: { status: "completed", requestId: "v1", duration: 20, duration_ms: 12875, url: "https://cdn.example/a.mp4" } };
const prompt = { id: "words", title: "台词", type: "prompt", text: "街角" };
const base = { id: "project", nodes: [video, audio, prompt], edges: [] };
const withClip = connectCanvasNodes(connectCanvasNodes(base, "clip", "sound"), "words", "sound");

test("the initial canvas gives video separate tail-frame and audio branches", () => {
  const project = initialCanvasFields("测试项目");
  assert.equal(project.nodes.length, 6);
  assert.equal(project.edges.length, 5);
  const frameNode = project.nodes.find(node => node.type === "frame");
  const audioNode = project.nodes.find(node => node.type === "audio");
  const videoNode = project.nodes.find(node => node.type === "video");
  assert.deepEqual(incomingNodes(project, frameNode.id), [videoNode]);
  assert.deepEqual(incomingNodes(project, audioNode.id), [videoNode]);
  assert.equal(audioNode.x, frameNode.x);
  assert.ok(audioNode.y > frameNode.y);
  assert.equal(audioNode.audioValues.mode, "reference");
});
const receipt = { job: {status: "completed"}, result: {
  audios: [{ url: "https://cdn.example/output/1", type: "speaker" }, { url: "https://cdn.example/output/2", type: "sfx" }],
  video_url: "https://cdn.example/remux.mp4", output_format: "ogg_opus", duration_ms: 4000,
  subtitles: [{ url: "https://cdn.example/subtitles", format: "srt" }],
  subtitles_source: [{ url: "https://cdn.example/original", format: "jsonl" }],
}};

test("a video connection selects the video quote, combines the script and sends the actual video URL only after the durable fence", async t => {
  const inputs = canvasAudioInputs(withClip, audio);
  assert.deepEqual(buildSeedAudioRequest(inputs.values,inputs.references).duration_hints, [{kind:"video",url:video.run.url,duration_ms:12875}]);
  assert.equal(inputs.values.prompt, "街角\n脚步声");
  assert.notEqual(canvasAudioInputs(base, audio).signature, inputs.signature);
  let fenced = false;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(fenced, true);
    assert.equal(url, "/api/seed-audio/generations");
    const sent = JSON.parse(init.body);
    calls.push(sent);
    assert.deepEqual(sent.parameters.video_urls, [video.run.url]);
    assert.equal(sent.duration_hints[0].duration_ms, 12875);
    assert.deepEqual(sent.parameters.include, ["video_url"]);
    assert.equal(sent.parameters.task_type, "generate");
    assert.equal(sent.parameters.prompt, inputs.values.prompt);
    assert.equal(init.headers.get("X-Music-Api-Key"), "fixture");
    return Response.json({job:{status:"submitted"}});
  });
  const result = await submitCanvasAudio({owner:"guest",project:withClip,node:audio,requestId:"fixture-id",connection:{mode:"own_key",key:"fixture",endpoint:"https://first.example/v1/audios/generations"},
    beforeDispatch: async () => { fenced = true; }});
  assert.equal(result.status, "pending");
  assert.equal(calls.length, 1);
  assert.ok(!JSON.stringify(calls).includes("canvas.invalid"));
});

test("querying the original submission never generates a second task and honors explicit failure", async t => {
  const methods = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    methods.push(init.method);
    if (init.method === "GET") { assert.equal(url, "/api/seed-audio/tasks/original"); return Response.json({error:"任务不存在"}, {status:404}); }
    if (url.endsWith("/quote")) return Response.json({quote:{estimated_duration_ms:12875,reserved_credits:4.5}});
    return Response.json({error:"余额不足",code:"CREDITS_INSUFFICIENT",submission_unknown:false},{status:409});
  });
  assert.equal((await queryCanvasAudio({requestId:"original",billingMode:"platform"},{mode:"platform"})).status, "pending");
  assert.deepEqual(methods, ["GET"]);
  const failed = await submitCanvasAudio({owner:"guest",project:withClip,node:audio,requestId:"fixture-id",connection:{mode:"platform"},expectedCredits:4.5,beforeDispatch:()=>{}});
  assert.equal(failed.status, "failed");
  assert.equal(failed.message, "余额不足");
});

test("failed audio nodes show the public reason and preserve the refund status", () => {
  const error = "请在说明中写出要朗读的完整台词。";
  assert.deepEqual(canvasAudioResult({job:{status:"failed", billing_status:"refunded", charged_credits:0, failure_reason:error}}),
    {status:"failed", message:error, billingStatus:"refunded", chargedCredits:0});
});

test("canvas refuses every mismatched credential or route locally and resumes the original task when its connection returns", async t => {
  const original={mode:"own_key",key:"key-of-first-service",endpoint:"https://first.example/v1/audios/generations",
    queryTemplate:"https://first.example/v1/tasks/{task_id}",authType:"bearer"};
  const snapshot={requestId:"original-request",billingMode:"own_key",connectionScope:seedAudioConnectionScope(original)};
  assert.match(snapshot.connectionScope,/^[a-f\d]{64}$/i);
  assert.ok(!JSON.stringify(snapshot).includes(original.key));
  const calls=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    calls.push({url,headers:init.headers,method:init.method});
    return Response.json({job:{status:"processing"}});
  });
  for (const change of [{mode:"platform"},{key:"replacement"},{key:""},{authType:"x-api-key"},
    {endpoint:"https://first.example/other/audios/generations"},{queryTemplate:"https://first.example/other/tasks/{task_id}"},
    {endpoint:"https://second.example/v1/audios/generations",queryTemplate:"https://second.example/v1/tasks/{task_id}"}]) {
    const other={...original,...change};
    assert.ok(canvasAudioRecoveryMessage(snapshot,other));
    assert.equal((await queryCanvasAudio(snapshot,other)).connectionMismatch,true);
  }
  assert.deepEqual(calls,[]);
  assert.equal(canvasAudioRecoveryMessage(snapshot,original),"");
  assert.equal((await queryCanvasAudio(snapshot,original)).status,"pending");
  assert.equal(calls.length,1);assert.equal(calls[0].method,"GET");assert.equal(calls[0].url,"/api/seed-audio/tasks/original-request");
  assert.equal(calls[0].headers.get("X-Music-Api-Key"),original.key);
  assert.equal(calls[0].headers.get("X-Music-Endpoint"),original.endpoint);
  assert.equal(calls[0].headers.get("X-Music-Query-Template"),original.queryTemplate);
});

test("platform recovery discards the selected custom connection and historical own-key runs only query the standard service", async t => {
  const other={mode:"own_key",key:"custom-key",endpoint:"https://service.example/v1/audios/generations",
    queryTemplate:"https://service.example/tasks/{task_id}",authType:"x-api-key",authHeaders:{Authorization:"Bearer account-fixture"}};
  const calls=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{calls.push([url,init.headers]);return Response.json({job:{status:"submitted"}});});
  const old={requestId:"legacy-task",billingMode:"own_key"};
  assert.equal((await queryCanvasAudio(old,other)).connectionMismatch,true);
  assert.equal(calls.length,0);
  await queryCanvasAudio({requestId:"platform-task",billingMode:"platform"},other);
  assert.equal(calls[0][1].get("X-Billing-Mode"),"platform");
  assert.equal(calls[0][1].get("Authorization"),other.authHeaders.Authorization);
  for (const name of ["X-Music-Api-Key","X-Music-Endpoint","X-Music-Auth-Type","X-Music-Query-Template"]) assert.equal(calls[0][1].get(name),null);
  const migrated={mode:"own_key",legacy:true,key:"old-key",endpoint:"",queryTemplate:"",authType:"bearer"};
  assert.equal(canvasAudioRecoveryMessage(old,migrated),"");
  await queryCanvasAudio(old,migrated);
  assert.equal(calls[1][0],"/api/seed-audio/tasks/legacy-task");
  assert.equal(calls[1][1].get("X-Music-Api-Key"),"old-key");
});

test("multi-track video and bilingual subtitles remain separate exports and the chosen track can feed a subsequent node", async t => {
  const result = canvasAudioResult(receipt);
  assert.equal(result.status, "completed");
  const node = {...audio, run:{...result, requestId:"audio1"}, outputIndex:1};
  const project = {...base, nodes:[node]};
  const files = canvasNodeDownloads(project, node);
  assert.deepEqual(files.map(file=>file.kind), ["audio","audio","video","subtitle","subtitle"]);
  assert.deepEqual(files.map(file=>canvasDownloadName(file).split(".").at(-1)), ["ogg","ogg","mp4","srt","jsonl"]);
  assert.deepEqual(canvasBatchDownloads(project), files);
  assert.equal(canvasInputInfo(node).kind,"audio");
  assert.equal(canvasInputInfo(node).duration_ms,undefined,"a task's combined billing duration does not describe one stem");
  assert.equal(canvasInputInfo({...node,outputDurations:{requestId:"audio1",values:{1:1500}}}).duration_ms,1500);
  assert.equal(canvasInputInfo({...node,outputDurations:{requestId:"old",values:{1:1500}}}).duration_ms,undefined);
  assert.equal((await readCanvasReference("guest", "project", node,"audio")).url, receipt.result.audios[1].url);
  assert.equal(canvasInputInfo({...node,outputIndex:2}).kind,"video");
  t.mock.method(globalThis, "fetch", async () => new Response('{"subtitle":"字幕"}\n',{headers:{"content-type":"application/x-ndjson"}}));
  assert.ok((await readCanvasDownload(files.at(-1),{})).size);
  assert.equal(canvasAudioResult({job:{status:"completed"},warning:"任务已生成，请补足积分后刷新。"}).message, "任务已生成，请补足积分后刷新。");
  assert.equal(canvasAudioResult({job:{status:"completed"},warning:"结果已过期"}).status, "completed");
});

test("a replaced video or unready link cannot reuse the previous duration or quote", () => {
  const oldVideo={...video,run:{...video.run,duration_ms:undefined}};
  const p={...withClip,nodes:[oldVideo,audio,prompt]};
  const first=canvasAudioInputs(p,audio);
  assert.equal(first.missingDurations.length,1);
  const measured={...audio,audioMeasured:{[first.missingDurations[0].key]:998}};
  const current=canvasAudioInputs(p,measured);
  assert.equal(current.connected[0].duration_ms,998);
  assert.equal(current.missingDurations.length,0);
  assert.notEqual(current.signature,first.signature);
  const changed=canvasAudioInputs({...p,nodes:[{...oldVideo,run:{...oldVideo.run,requestId:"replacement"}},audio,prompt]},measured);
  assert.equal(changed.connected[0].duration_ms,undefined);
  assert.equal(changed.missingDurations.length,1);
  const pending=canvasAudioInputs({...p,nodes:[{...oldVideo,run:{status:"pending",url:video.run.url}},audio,prompt]},measured);
  assert.deepEqual(pending.references,[]);
  assert.deepEqual(pending.unavailable,["镜头"]);
  const empty=canvasAudioInputs({nodes:[audio],edges:[]},{...audio,audioValues:defaultSeedAudio("text")});
  assert.throws(()=>buildSeedAudioRequest(empty.values,empty.references,{forQuote:true}),/请输入/);
});

test("platform checks the final real URLs, duration and receipt against the approved amount before the only paid request", async t => {
  const direct={kind:"audio",name:"对白",url:"https://cdn.example/voice.wav",duration_ms:4500,duration_receipt:"signed-duration"};
  const node={...audio,audioValues:{...defaultSeedAudio("separate"),prompt:"分离两轨"},audioReferences:[direct]};
  const project={id:"project",nodes:[node],edges:[]};
  const calls=[];let held=false;
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    const body=JSON.parse(init.body);
    calls.push([url,body]);
    if(url.endsWith("/quote")) return Response.json({quote:{reserved_credits:1.5,estimated_duration_ms:9000,estimated_tracks:2}});
    assert(held);return Response.json({job:{status:"submitted"}});
  });
  const options={owner:"user",project,node,requestId:"original",connection:{mode:"platform"},beforeDispatch:()=>{held=true;}};
  const stale=await submitCanvasAudio({...options,expectedCredits:1});
  assert.equal(stale.quoteChanged,true);assert.equal(held,false);assert.equal(calls.length,1);
  const good=await submitCanvasAudio({...options,expectedCredits:1.5});
  assert.equal(good.status,"pending");assert.equal(calls.length,3);
  const [,quote]=calls[1], [url,body]=calls[2];
  assert.equal(url,"/api/seed-audio/generations");
  assert.deepEqual(quote.reference_receipts,["signed-duration"]);
  assert.deepEqual(quote.duration_hints,[{kind:"audio",url:direct.url,duration_ms:4500}]);
  assert.deepEqual(body,{request_id:"original",...quote,expected_reserved_credits:1.5});
});

test("unfinished upstream media stops before any request and disconnecting a prompt invalidates confirmation", async t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected network"); });
  const project = {...withClip, nodes:[{...video,run:{status:"pending"}}, audio, prompt]};
  const failure = await submitCanvasAudio({owner:"guest",project,node:audio,requestId:"fixture-id",connection:{},beforeDispatch:() => assert.fail("unexpected dispatch")});
  assert.equal(failure.status, "failed"); assert.match(failure.message, /镜头/);
  assert.notEqual(canvasAudioInputs(withClip,audio).signature, canvasAudioInputs({...withClip,edges:withClip.edges.slice(0,1)},audio).signature);
  const next = {...audio, id:"next",type:"audio"};
  const connected = connectCanvasNodes({...withClip,nodes:[...withClip.nodes,next]},audio.id,next.id);
  assert.throws(()=>connectCanvasNodes(connected,next.id,audio.id),/流回/);
});
