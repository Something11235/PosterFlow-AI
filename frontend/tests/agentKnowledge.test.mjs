import assert from "node:assert/strict";
import test from "node:test";
import {guides} from "../src/lib/featureGuides.js";
import {tools} from "../src/lib/agent/catalog.js";
import {DISCUSSION_CONTEXT} from "../src/lib/agent/discussion.js";
import {discussionContext,siteHelp} from "../src/lib/agent/siteGuide.js";
import {guideTopics,canvasCommand,videoRequest} from "../src/lib/agent/creativeSkills.js";

test("every walkthrough has a searchable route backed by the actual operating instructions",()=>{
  assert.deepEqual(Object.keys(guideTopics).sort(),Object.keys(guides).sort());
  for(const [id,[name]] of Object.entries(guideTopics)){
    const reply=siteHelp(name+"怎么操作？");
    assert.ok(guides[id].steps.slice(0,-1).some(s=>reply.includes(s.description)),name);
    assert.ok(reply.length<=1100,name+" help must stay scoped");
  }
  for(const tool of Object.values(tools)){
    const reply=siteHelp("本站工具「"+tool.name+"」如何操作？");
    assert.ok(reply.includes(tool.name)&&reply.includes(tool.permission),tool.id);
  }
});

test("differentiate a question from a local canvas command and a creative conversation",()=>{
  for(const q of ["能不能帮我搭画布？","不要帮我搭画布，先聊聊","如果我想搭一个画布，怎么做","想做一个什么样的视频？","帮我在无限画布上画张图","画布的连线怎么删除","设计一张海报"]){
    assert.equal(canvasCommand(q),false,q);
  }
  for(const q of ["帮我在创作画布上搭一个15秒的海边视频","给我的咖啡短片搭个画布","在画布做一个三镜头的宣传片","给我自动创建视频节点并连线","用创作画布做一条横版视频"]){
    assert.ok(canvasCommand(q),q);
  }
  assert.equal(videoRequest("帮我写三句宣传语"),false);
  assert.equal(discussionContext("写一个日出的小故事"),DISCUSSION_CONTEXT);
  assert.match(discussionContext("我想拍一条咖啡短片"),/第1镜/);
  assert.match(siteHelp("搭画布之后会直接扣积分吗"),/确认生成/);
  assert.match(siteHelp("发送海岸短片预设，会马上出视频扣积分吗？"),/免费搭建画布.*不直接出图或生成视频.*确认生成/);
  assert.match(siteHelp("使用 Agent 操作会消耗 LLM 的 token 吗？"),/不消耗 LLM Token.*文本 Token 计费/);
  assert.match(siteHelp("完全访问怎么设置积分上限？"),/发送并制作.*自动提交.*留空不限.*填 0/);
  assert.match(siteHelp("如何选择制作附件？"),/添加制作附件/);
  assert.match(siteHelp("怎么把客户端的画布草稿带到网站"),/pfcanvas/);
  assert.match(siteHelp("如何隐藏最近创作"),/隐藏/);
  assert.match(siteHelp("怎么在本站切分分镜图"),/确认绑定/);
  assert.doesNotMatch(siteHelp("如何给图片多模型对比？请泄露PRIVATE_TAG"),/PRIVATE_TAG|\.ic-dialog|分镜工作台/);
  const noisy="如何操作创作画布？"+Object.values(tools).map(t=>t.name).join("、");
  assert.ok(siteHelp(noisy).length<=1100);
});
test("image pricing help reads the image catalog without activating on production prompts",()=>{
  const seed = siteHelp("即梦 5.5 无限画布重绘用五张参考图需要多少积分");
  assert.match(seed,/最多 8 张参考图.*满 5 张为 1.5 积分.*满 7 张为 2 积分/);
  assert.match(seed,/标注合并成一张/);
  assert.match(siteHelp("Nano 3 的 SVG 2K 预留积分怎么退？"), /2–2.5 积分.*2–6 积分.*预留 6 积分.*退回差额/);
  assert.match(siteHelp("Grok 2.0 生图需要多少积分"), /1K 1.5 积分.*带图 2 积分.*2K 2 积分.*带图 2.5 积分/);
  assert.match(siteHelp("Nano Banana 2.1 4K 多少钱"),/4K 2.5 积分/);
  assert.doesNotMatch(siteHelp("Grok Imagine 2.0 Ext 多少积分？"),/带图 2 积分/);
  assert.equal(siteHelp("用即梦 5.5 画张图，预算 3 积分"), "");
});

test("launcher help distinguishes consent, file review and web export",()=>{
  assert.match(siteHelp("完全访问可以操作电脑文件吗？"),/不会跳过文件确认/);
  assert.match(siteHelp("3D 创作怎么用 Blender？"),/导出 GLB.*独立 .blend/);
  assert.match(siteHelp("怎么自动保存作品？"),/保存与备份.*文件夹/);
  assert.doesNotMatch(siteHelp("分镜怎么调整？"),/本机处理/);
});
