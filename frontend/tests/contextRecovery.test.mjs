import assert from "node:assert/strict";
import test from "node:test";
import {prepareContext} from "../src/lib/aiChat.js";
import {countTokens, clipTokens} from "../src/lib/contextTokens.js";

const astra="gpt-6.3-astra", deepseek="deepseek-v4.1-flash";
test("a blocked module worker does not stop a Safari chat, or change token counts and clipping", async t=>{
  const input=["你好","Hello world","🌊 潮汐  🌊"];
  const expected=await countTokens(astra,input);
  const prefix=await clipTokens(astra,input[2],4);
  const next={model:astra,text:"你好",images:[],files:[]};
  const history=[{text:"第一问",reply:"回答"},{pending:true,text:"未发出"}];
  const context=await prepareContext(history,next);
  const prior=globalThis.Worker, win=globalThis.window;
  t.after(()=>{globalThis.Worker=prior;globalThis.window=win;});
  globalThis.window={};
  globalThis.Worker=class {constructor(){throw new Error("SecurityError");}};
  assert.deepEqual(await prepareContext(history,next),context);
  assert.deepEqual(await countTokens(astra,input),expected);
  assert.equal(await clipTokens(astra,input[2],4),prefix);
  assert.deepEqual(await countTokens(deepseek,["你好"]),[1]);
});

test("a crashed worker recovers all pending counts, and a failed vocabulary load retries locally", async t=>{
  const prior=globalThis.Worker, win=globalThis.window;
  t.after(()=>{globalThis.Worker=prior;globalThis.window=win;});
  globalThis.window={};
  let mode="crash",terminations=0;
  globalThis.Worker=class {
    postMessage({id}){
      queueMicrotask(()=>mode==="crash" ? this.onerror({}) : this.onmessage({data:{id,error:true}}));
    }
    terminate(){terminations++;}
  };
  assert.deepEqual(await Promise.all([countTokens(astra,["你好"]),countTokens(astra,["Hello world"])]),[[1],[2]]);
  mode="vocabulary";
  assert.deepEqual(await countTokens(astra,["你好"]),[1]);
  assert.equal(terminations,2);
});
