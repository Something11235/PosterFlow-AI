import test from "node:test";
import assert from "node:assert/strict";
import {MODEL_BADGE_GROUPS} from "../src/lib/modelBadgeCatalog.js";
import {SEED_TTS_MODEL} from "../src/lib/audioModels.js";
import {requestedModel} from "../src/lib/agent/modelIntent.js";

const actions={video:"做视频",image:"生成分镜图",chat:"写分镜脚本",audio:"配音",tts:"朗读"};
const model=(goal,runner,shot)=>requestedModel(goal,runner,shot)?.model;
function empty(goal){
  for(const runner of Object.keys(actions))assert.equal(requestedModel(goal,runner),null,goal+" · "+runner);
}

test("every currently selectable platform label and ID maps to its exact typed service",()=>{
  for(const group of MODEL_BADGE_GROUPS.filter(g=>g.value!=="music")){
    for(const {value:id,label} of group.options){
      const runner=group.value==="text"?"chat":id===SEED_TTS_MODEL?"tts":group.value;
      for(const name of [id,label]){
        const text="请用 "+name+" "+actions[runner];
        for(const key of Object.keys(actions)){
          assert.deepEqual(requestedModel(text,key),key===runner?{model:id,label}:null,text+" · "+key);
        }
      }
    }
  }
});

test("multistage request, explicit local override and direct scope",()=>{
  const task="用 6.3 Astra 写脚本，图片用 Nano Banana 3，第二镜改用即梦 5.5，视频用 Seedance 2.6，配音用 Seed TTS 3.0";
  assert.equal(model(task,"chat"),"gpt-6.3-astra");
  assert.equal(model(task,"image"),"gemini-nano-banana-3");
  assert.equal(model(task,"image",1),"gemini-nano-banana-3");
  assert.equal(model(task,"image",2),"seedream-5-5");
  assert.equal(model(task,"video",2),"seedance-2-6");
  assert.equal(model(task,"tts",2),SEED_TTS_MODEL);
  assert.equal(requestedModel(task,"audio"),null);
  const local="第 1 镜用 可灵 ４．５，镜头二改用 Seedance 2 . 6 Flash，镜头03用 FLUX 3";
  assert.equal(requestedModel(local,"video"),null);
  assert.equal(model(local,"video",1),"kling-v4.5-preview");
  assert.equal(model(local,"video",2),"seedance-2-6-flash");
  assert.equal(model(local,"video",3),"flux-3-video");
  assert.equal(requestedModel(local,"video",4),null);
});

test("suffix action identifies the target in a longer sentence or adjacent service assignments",()=>{
  const task="整条视频使用Seed TTS 3.0配音";
  assert.equal(requestedModel(task,"video"),null);
  assert.equal(model(task,"tts"),SEED_TTS_MODEL);
  const pipeline="图片用Nano Banana3视频用Seedance2.6旁白用 Seed Audio 1.5";
  assert.equal(model(pipeline,"image"),"gemini-nano-banana-3");
  assert.equal(model(pipeline,"video"),"seedance-2-6");
  assert.equal(model(pipeline,"audio"),"seed-audio-1.5");
  assert.equal(requestedModel(pipeline,"tts"),null);
  assert.equal(model("用 gpt image 2 点 6 Flare 生图","image"),"gpt-image-2.6-flare");
  assert.equal(model("用 MJ V9 画图","image"),"midjourney-v9");
  assert.equal(model("用 Midjourney 9 画图","image"),"midjourney-v9");
  assert.notEqual(model("用 Niji V9 画图","image"),"midjourney-v9");
  assert.equal(model("用 MJ V8.2 画图","image"),"midjourney-v8.2");
  assert.equal(model("图片用香蕉3","image"),"gemini-nano-banana-3");
  assert.equal(model("脚本由 Claude 5.6 Opus 编写","chat"),"claude-opus-5-6");
});

test("ignore ordinary production materials, negation, examples and comparison questions",()=>{
  for(const goal of [
    "做一个15秒的短片，画三个分镜，给视频配音",
    "设计分镜脚本然后使用生图版块生成分镜图最后再使用视频版块生成视频最后再用音频版块帮我配音一条龙搞定一个短片",
    "使用我提供的图片生成视频","用AI帮我写脚本","用参考素材生图，再用分镜图做视频","用 Agent 做一个视频",
    "请勿使用 Seedance 2.6 做视频","别用即梦5.5","不要用 Nano Banana 3 和 GPT Image 2.6 Flare 生图",
    "想聊聊用 Seedance 2.6 做视频","对比一下可灵4.5与Seedance2.6哪个好",
    "我可以用 Seed TTS 3.0 配音吗？","之前用 Nano Banana 3 生图","影片标题《用 Seedance 2.6 做视频》"
  ])empty(goal);
  assert.equal(model("不要用即梦 5.5，改用 Nano Banana 3 生图","image"),"gemini-nano-banana-3");
});

test("ambiguous, conflicting, mismatched, retired and unavailable models surface errors",()=>{
  for(const [runner,goal] of [
    ["image","用 Flare 生图"],["image","图用 Flare"],["image","用 GPT Image 2.6 生图"],["image","用 Seedream 5.0 Lite 生图"],
    ["image","用 Nano Banana 3 和即梦 5.5 生图"],["video","视频用Seedance 2.6，视频再用可灵4.5"],
    ["image","用 Seedance 2.6 生图"],["video","用Unknown-X做视频"],["video","用云雀做视频"],
    ["chat","脚本模型用GPT-4"],["audio","用 Seed Audio 1.5 配音，配音用 Seed TTS 3.0"],
    ["video","用Seedance 2.6 或者 2.5做视频"],["video","用Seedance 2.6 Max 做视频"]
  ]){
    const result=requestedModel(goal,runner);
    assert.ok(result?.error&&!result.model,goal);
  }
  assert.equal(model("图片用 Nano Banana 3，再用香蕉3生成海报","image"),"gemini-nano-banana-3");
});

test("a long repeated clause can still end in a valid explicit request",()=>{
  assert.equal(model("用生成指定".repeat(1190)+"，请用可灵4.5做视频","video"),"kling-v4.5-preview");
});
