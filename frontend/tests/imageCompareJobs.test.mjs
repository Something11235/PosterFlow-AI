import test from "node:test";
import assert from "node:assert/strict";
import { comparisonRequest, comparisonRows, imageServiceFor, lowBalance, nextComparisons, retryComparison } from "../src/lib/imageCompareJobs.js";
import { createImageTaskStore, IMAGE_TASK_LIMIT } from "../src/lib/imageTasks.js";

const gpt = "gpt-image-2.6-flare", banana = "gemini-nano-banana-3";
const draft = Object.freeze({
  source:Symbol("current service"), billingMode:"platform", prompt:"  同一座山  ", referenceFiles:[{name:"mountain.png"}],
  resolution:"2K", outputFormat:"png", size:"custom", customSize:{width:1024,height:1024}, count:4,
  negativePrompt:"多余文字", negativeModel:"custom", apiKey:"ignored", endpoint:"ignored",
});
const jobs = [gpt,banana,"seedream-5-5","gpt-image-2.5-flare"].map((model,i)=>({id:"test-"+i,model}));

test("comparison jobs share original inputs, never upload paths, credentials or the main form count",()=>{
  const a = comparisonRequest(draft, banana, "1"), b = comparisonRequest(draft, "seedream-5-5", "2");
  assert.equal(a.files,draft.referenceFiles);
  assert.equal(a.files,b.files);
  assert.equal(b.comparison,draft.source);
  assert.deepEqual(a.body,{prompt:"同一座山",request_id:"1",count:1,quality:"auto",platform_model:banana,
    size:"custom",custom_width:1024,custom_height:1024,resolution:"2K",output_format:"png"});
  a.body.reference_storage_paths=["from-first-job"];
  assert.equal(b.body.reference_storage_paths,undefined);
  assert.equal(b.body.request_id,"2");
  assert.equal(b.body.platform_model,b.model);
  assert.doesNotMatch(JSON.stringify(b),/ignored/);
});

test("own key jobs omit platform billing and forward negative text only to the configured model",()=>{
  const own={...draft,billingMode:"own_key"};
  const a=comparisonRequest(own,"custom","1"), b=comparisonRequest(own,"gpt-image-2.5-flare","2");
  assert.equal(a.body.platform_model,undefined);
  assert.equal(b.body.platform_model,undefined);
  assert.equal(a.body.negative_prompt,"多余文字");
  assert.equal(b.body.negative_prompt,undefined);
  assert.equal(a.body.resolution,undefined);
  assert.equal(b.body.resolution,"2K");
  assert.equal(comparisonRequest(draft,"grok-imagine-2.0-ext","3").body.resolution,undefined);
});

test("each selected model uses its own configured route",()=>{
  const services={legacy:{},apimart:{},buytoken:{}};
  assert.equal(imageServiceFor(gpt,services),services.buytoken);
  assert.equal(imageServiceFor(banana,services),services.apimart);
  assert.equal(imageServiceFor("gpt-image-2.5-flare",services),services.legacy);
});

test("balance check retains the four decimals hidden by display rounding",()=>{
  assert.equal(lowBalance("2.4999",2.5),true);
  assert.equal(lowBalance("2.5000",2.5),false);
  assert.equal(lowBalance(null,2.5),false);
  assert.equal(lowBalance(0,null),false);
});

test("comparisons respect normal image tasks already running and fill the next slot only once",()=>{
  const store=createImageTaskStore(IMAGE_TASK_LIMIT,"demo",{storage:null});
  const reserved=new Set();
  const run=()=>{
    const tasks=store.getSnapshot();
    const next=nextComparisons(comparisonRows(jobs,tasks),tasks,reserved,IMAGE_TASK_LIMIT);
    for (const job of next) {
      reserved.add(job.id);
      assert.ok(store.start(job.id,{prompt:"mountain",model:job.model,billingMode:"platform"}));
    }
    return next.map(job=>job.id);
  };
  assert.ok(store.start("ordinary",{prompt:"sea",model:gpt,billingMode:"platform"}));
  assert.deepEqual(run(),["test-0","test-1"]);
  assert.deepEqual(run(),[]);
  store.finish("test-0",{images:[{filename:"ok.png"}]});
  assert.deepEqual(run(),["test-2"]);
  store.finish("ordinary",{error:{message:"error"}});
  assert.deepEqual(run(),["test-3"]);
  assert.deepEqual(nextComparisons(comparisonRows(jobs,[]),[],reserved,3),[]);
});

test("unconfirmed, in-flight, completed and missing jobs never become new submissions",()=>{
  const batch={jobs:jobs.map(job=>({...job,sent:true}))};
  const rows=comparisonRows(batch.jobs,[{id:"test-0",status:"completed"},{id:"test-1",status:"pending"},
    {id:"test-2",status:"running",active:true}]);
  assert.deepEqual(rows.map(row=>row.status),["completed","pending","running","missing"]);
  for (const row of rows) assert.equal(retryComparison(batch,row,()=>assert.fail("unexpected retry")),batch);
  assert.deepEqual(nextComparisons(rows,[],new Set(),3),[]);
});

test("a retry preserves successful tasks and double clicks only create one fresh id",()=>{
  const batch={draft,jobs:[jobs[0],{...jobs[1],sent:true},{...jobs[2],message:"cancelled"}]};
  const rows=comparisonRows(batch.jobs,[{id:"test-0",status:"completed"},{id:"test-1",status:"failed"}]);
  const next=retryComparison(batch,rows[1],()=>"new");
  const twice=retryComparison(next,rows[1],()=>assert.fail("duplicate retry"));
  assert.equal(twice.draft,draft);
  assert.equal(twice.jobs[0],batch.jobs[0]);
  assert.equal(twice.jobs[2],batch.jobs[2]);
  assert.deepEqual(twice.jobs[1],{id:"new",model:banana,sent:false,message:""});
  assert.deepEqual(nextComparisons(comparisonRows(twice.jobs,[rows[0].task]),[],new Set(),3).map(j=>j.id),["new"]);
});
