import {test} from "node:test";
import assert from "node:assert/strict";
import {addVersion,assetFile,assetLink,copyToProject,fileLink} from "../src/lib/personalAssets.js";
import {insertAsset,moveReference,numberProblem,activeMention} from "../src/lib/namedReferences.js";
import {recipeData,recipeQuote,importRecipe,exportRecipe,RECIPE_FILE_BYTES} from "../src/lib/creativeRecipe.js";
import {DEFAULT_PLATFORM_MODEL} from "../src/lib/provider.js";
import {bindProjectLibraryAsset} from "../src/lib/canvasProjectLibrary.js";
import {addStoryboardShots} from "../src/lib/creationCanvasStoryboard.js";
test("long local recipes preserve both prompts across export/import without exposing credentials",()=>{
  const prompt="起始"+"夜景🌠".repeat(34000)+"末尾";
  const negativePrompt="多余文字".repeat(9000)+"不要签名";
  const input={model:DEFAULT_PLATFORM_MODEL,billingMode:"platform",referenceFiles:[],
    prompt,negativePrompt:negativePrompt+" https://example.test/private?token=xyz"};
  const row=recipeData(input,"完整原稿");
  assert.equal(row.prompt,prompt);
  assert.equal(row.negativePrompt,negativePrompt+" [链接已移除]");
  const transferred=importRecipe(exportRecipe(row));
  assert.equal(transferred.prompt,prompt);
  assert.equal(transferred.negativePrompt,row.negativePrompt);
  assert.throws(()=>importRecipe("文".repeat(Math.ceil(RECIPE_FILE_BYTES/3))),/2 MB/);
  assert.throws(()=>exportRecipe({...row,prompt:"字".repeat(Math.ceil(RECIPE_FILE_BYTES/3))}),/2 MB/);
});

const version=(id="v1")=>({id,sha256:"hash"+id,blob:new Blob([id],{type:"image/png"}),type:"image/png",createdAt:1});
const data={title:"车站",category:"scene"}, item={id:"asset-1",...addVersion(null,data,version())};
test("stable version pinned in project B, only third shot affected",()=>{
 const a=addVersion(item,data,version("v2"));
 assert.equal(item.versions.length,1);
 const p=addStoryboardShots({nodes:[],edges:[]},Array(6).fill({}));
 const b=copyToProject(p,"copy",assetLink(a,a.versions[0]),"a.png");
 const c=copyToProject(b,"copy2",assetLink(a,a.versions[1]),"b.png");
 const entry=c.projectLibrary[0];
 assert.equal(entry.primaryId,b.projectLibrary[0].primaryId);
 const third=b.storyboard.shots[2];
 const bound=bindProjectLibraryAsset(c,entry.id,entry.primaryId,[third.id],"image",{});
 const updated=bindProjectLibraryAsset(bound,entry.id,entry.versions[1].id,[third.id],"image",{});
 assert.equal(updated.edges.length,p.edges.length+1);
 assert.equal(updated.edges.at(-1).to,third.imageNodeId);
 assert.equal(updated.nodes.at(-1).personal.version,"v2");
 assert.equal(bound.nodes.at(-1).personal.version,"v1");
 assert.throws(()=>copyToProject(c,"copy",assetLink(a,a.versions[0]),"a.png"),/已有/);
});
test("same title and distinct versions, exact prompt ordering and model limits",()=>{
 const a=addVersion(item,data,version("v2")), f1=assetFile(a,a.versions[0]),f2=assetFile(a,a.versions[1]);
 assert.equal(fileLink(f1).version,"v1");assert.equal(fileLink(f2).number,2);
 const files=insertAsset([f1],f2,{limit:2}).referenceFiles;
 const result=moveReference("@图1 在 @图2 等车",files,1,0);
 assert.deepEqual(result.referenceFiles,[f2,f1]);assert.equal(result.prompt,"@图2 在 @图1 等车");
 assert.match(numberProblem("@图3",2),/@图3/);
 assert.equal(activeMention("在 @车站 等车",5).term,"车站");
 assert.throws(()=>insertAsset([f1],f2,{limit:1}),/最多支持/);
 assert.throws(()=>insertAsset([],f2,{limit:0}),/不支持/);
});
test("recipe whitelist, numbered slots and current quote only",()=>{
 const f=assetFile(item,item.versions[0]);
 const row=recipeData({model:DEFAULT_PLATFORM_MODEL,billingMode:"platform",referenceFiles:[f],
   prompt:"@图1 https://example.com/?signature=abc&token=def",negativePrompt:"sk-"+"x".repeat(32),source:{apiKey:"private"}},"等车");
 assert.equal(row.refs[0].id,item.id);assert.equal(row.refs[0].version,"v1");
 const text=JSON.stringify(recipeData(row,row.title,{portable:true}));
 assert.doesNotMatch(text,/signature|asset-1|车站|private|xxxx|sha256/);
 assert.deepEqual(importRecipe(text).refs,[{slot:1}]);
 const context={billingMode:"platform"};
 assert.match(recipeQuote(row,[null],context).reason,/待替换/);
 assert.match(recipeQuote({...row,model:"retired"},[f],context).reason,/不可用/);
 assert.ok(recipeQuote({...row,negativePrompt:""},[f],context).price>0);
 assert.match(recipeQuote(row,[f],{billingMode:"own_key"}).reason,/服务方式/);
});
