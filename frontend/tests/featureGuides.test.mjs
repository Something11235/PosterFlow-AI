import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {guides} from "../src/lib/featureGuides.js";

test("every shared guide has a replay button and a bounded workspace with usable steps",()=>{
  const components=fileURLToPath(new URL("../src/components/",import.meta.url));
  const entries=new Set();
  for(const path of readdirSync(components,{recursive:true}).filter(file=>file.endsWith(".jsx"))){
    const code=readFileSync(join(components,path),"utf8");
    for(const match of code.matchAll(/<FeatureGuide\b[^>]*?\bname=["']([^"']+)["']/g))entries.add(match[1]);
  }
  assert.deepEqual(entries,new Set(Object.keys(guides)));
  for(const name of ["inspiration","compare","frames","library","assets","mentions","recipes","utilities","recent","community",
    "share","workflow","film","assistant","motion","agent"])assert(entries.has(name),name);
  for(const [name,{scope,steps}] of Object.entries(guides)){
    assert(scope&&steps.length>=2,name);
    assert.equal(new Set(steps.map(s=>s.title)).size,steps.length);
    assert.equal(steps.at(-1).target,'[data-feature-guide="'+name+'"]');
    assert.match(steps.at(-1).title,/重看/);
    for(const {target,title,description} of steps)assert(target&&title.trim()&&description.trim(),name);
  }
});
