import test from "node:test";
import assert from "node:assert/strict";
import {CINEMATIC_PRESET,presetStep} from "../src/lib/cinematicPreset.js";

test("one canonical movie prompt, fill twice, append, undo and redo preserve cursor and scroll",()=>{
  const text="帮我制作一支电影级的产品宣传片，你可以使用本站所有工具，自行决定制作方案。";
  assert.equal(CINEMATIC_PRESET.text,text);
  assert.equal(CINEMATIC_PRESET.label,"试试电影级宣传片");
  const draft={value:"耳机在风里",start:1,end:4,direction:"backward",scroll:68};
  const first=presetStep(draft,null);
  assert.equal(first.next.end,text.length);
  const second=presetStep(first.next,first.backup);
  assert.deepEqual(second,first);
  const edited={...first.next,value:text+"耳机"};
  const undo=presetStep(edited,second.backup,true);
  assert.deepEqual(undo.next,draft);
  assert.deepEqual(presetStep(undo.next,undo.backup,true).next,edited);
});
