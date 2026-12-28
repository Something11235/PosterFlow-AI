import {test} from "node:test";
import assert from "node:assert/strict";
import {durationSeconds,omissions} from "../src/lib/productionInstructions.js";
import {planMotion} from "../src/lib/motion/plan.js";
import {constraints,planGoal} from "../src/lib/agent/plan.js";
import {checkPlan} from "../src/lib/agent/state.js";

test("Chinese numeric requests apply to the right unit without changing source wording",()=>{
  const goal="为「一二三」写十二页 PPT，做两张海报。";
  const plan=planGoal(goal);
  assert.equal(plan.goal,goal);
  assert.equal(plan.steps.find(s=>s.tool==="slides").params.pages,12);
  assert.equal(plan.steps.filter(s=>s.tool==="poster").length,2);
  assert.equal(planGoal("做二十一页 PPT").steps.at(-1).params.pages,21);
  assert.throws(()=>planGoal("做三十一页 PPT"),/30/);
  assert.equal(planGoal("请 AI 制作十二页 PPT").steps.at(-1).params.pages,12);
  assert.equal(planGoal("选择第十一张图片").steps.at(-1).params.index,11);
  assert.equal(durationSeconds("一分三十秒"),90);
  assert.equal(durationSeconds("一分半"),90);
  assert.equal(durationSeconds("四十五秒"),45);
  assert.equal(durationSeconds("两分钟"),120);
  assert.equal(durationSeconds("耳机 H1S"),30);
  assert.equal(durationSeconds("０８秒"),8);
  assert(planGoal("为耳机制作三分钟宣传片").questions.length);
});

test("take the smallest explicit credit limit, including zero and Chinese decimal units",()=>{
  assert.equal(constraints("预算为十二积分，最多花费二点三五个积分",{budget:"5"}).budget,23500);
  assert.equal(constraints("预算不超过三积分",{budget:0}).budget,0);
  assert.equal(constraints("不得超过０．０００１积分").budget,1);
  assert.equal(constraints("积分上限 3.7",{budget:"2.01"}).budget,20100);
  assert.throws(()=>constraints("最多使用零点零零零零一积分"),/四位/);
  const row=planGoal("只写方案，最多用零点五积分");
  assert.equal(row.policy.budget,5000);
  assert.throws(()=>checkPlan({...row,policy:{...row.policy,budget:5001}}),/上限/);
});

test("one brief can request both layouts and omit multiple paid and local tracks",()=>{
  const goal="为耳机做四十五秒宣传片，横竖版各一份，不需要配音、字幕和背景音乐。";
  const plans=planGoal(goal).steps;
  const renders=plans.filter(s=>s.tool==="render");
  assert.deepEqual(renders.map(s=>[s.params.seconds,s.params.ratio]),[[45,"16:9"],[45,"9:16"]]);
  assert(renders.every(s=>s.params.silent));
  assert(!plans.some(s=>["captions","score","voice","speech","song"].includes(s.tool)));
  const doc=planMotion({prompt:goal});
  assert.equal(doc.tracks.score.enabled,false);
  assert(doc.order.every(id=>doc.shots[id].caption===""));
  const fromSource=planMotion({prompt:"耳机。\n资料写着不要字幕，禁止配乐。",instructions:"为耳机制作一支宣传片。"});
  assert.equal(fromSource.tracks.score.enabled,true);
  assert(fromSource.order.some(id=>fromSource.shots[id].caption));
  assert.equal(omissions("不要旁白，保留音乐").noScore,false);
  assert.equal(omissions("不需要配乐，添加配音").noVoice,false);
  assert(!planGoal("写一首春天的诗").steps.some(s=>s.tool==="song"));
});
