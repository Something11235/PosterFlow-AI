import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryName, ensureCategory, libraryCategory, projectCategories, removeCategory, saveCategory, validateCategories,
} from "../src/lib/libraryCategories.js";
import {renameProjectLibraryAsset, saveProjectLibraryImage} from "../src/lib/canvasProjectLibrary.js";
import {addVersion, assetLink, copyToProject, personalCategories} from "../src/lib/personalAssets.js";
import {projectCanvas} from "../src/lib/agent/archiveCanvas.js";

test("custom names keep their spelling and reject blank, duplicate, reserved and invalid categories",()=>{
  const p=saveCategory({}, "  A 参考　");
  const {id}=p.libraryCategories[0];
  assert.equal(projectCategories(p)[id],"A 参考");
  assert.throws(()=>saveCategory(p,"Ａ　参考"),/同名/);
  assert.throws(()=>saveCategory(p,"a   参考"),/同名/);
  for(const name of ["",null,"   ","\u200b","a\nxyz","a\u202ez","x".repeat(33),"参考素材","授权音色","全部素材","道具"])
    assert.throws(()=>categoryName(name));
  assert.throws(()=>validateCategories([{id:"__proto__",name:"自定义"}]));
  assert.throws(()=>validateCategories([...p.libraryCategories,{id,name:"重复ID"}]));
  assert.throws(()=>validateCategories([...p.libraryCategories,{id:crypto.randomUUID(),name:"Ａ 参考"}]));
  assert.throws(()=>saveCategory(p,"新名称","unknown"));
  assert.throws(()=>removeCategory(p,"scene"));
  assert.equal(ensureCategory(p,"a 参考").id,id);
});

test("rename and move preserve reference versions, binding and the primary version across category removal",()=>{
  let project=saveCategory({nodes:[],edges:[]},"海报");
  const {id}=project.libraryCategories[0];
  project=saveProjectLibraryImage(project,"image1",{name:"正面",category:id,filename:"a.png"});
  const [first]=project.projectLibrary;
  project=saveProjectLibraryImage(project,"image2",{id:first.id,name:"正面",category:id,filename:"b.png"});
  project.nodes.push({libraryItemId:first.id,libraryVersionId:first.primaryId});
  const saved=saveCategory(project,"宣传海报",id);
  assert.equal(projectCategories(saved)[libraryCategory(first)],"宣传海报");
  const removed=removeCategory(saved,id);
  assert.equal(libraryCategory(removed.projectLibrary[0]),"reference");
  assert.equal(removed.projectLibrary[0].versions.length,2);
  assert.strictEqual(removed.projectLibrary[0].versions,saved.projectLibrary[0].versions);
  assert.strictEqual(removed.nodes,saved.nodes);
  assert.equal(saved.projectLibrary[0].categoryId,id);
  const moved=renameProjectLibraryAsset(saved,first.id,"背面","prop");
  assert.equal(moved.projectLibrary[0].title,"背面");
  assert.equal(libraryCategory(moved.projectLibrary[0]),"prop");
  assert.equal(moved.projectLibrary[0].primaryId,first.primaryId);
  assert.throws(()=>renameProjectLibraryAsset(removed,first.id,"正面",id),/分类不存在/);
});

test("personal versions copy by name, never by a project-local folder id, and survive private archives",()=>{
  const item={...addVersion(null,{category:"reference",customCategory:"饰品",title:"挂件"},{id:"v1",sha256:"h1"}),id:"link"};
  assert.equal(personalCategories([item])["custom:饰品"],"饰品");
  const link=assetLink(item,item.versions[0]);
  const a=copyToProject({name:"A",nodes:[],edges:[]},"img1",link,"a.png");
  const b=copyToProject({name:"B",nodes:[],edges:[]},"img2",link,"a.png");
  assert.notEqual(a.libraryCategories[0].id,b.libraryCategories[0].id);
  assert.throws(()=>copyToProject(a,"img3",link,"a.png"),/已有这一版/);
  const again=copyToProject(a,"img4",{...link,id:"link2"},"a.png");
  assert.equal(again.libraryCategories.length,1);
  const restored=projectCanvas(a,asset=>asset);
  assert.deepEqual(restored.libraryCategories,a.libraryCategories);
  assert.equal(restored.projectLibrary[0].categoryId,a.libraryCategories[0].id);
  assert.equal(restored.projectLibrary[0].personalId,undefined);
  assert.throws(()=>projectCanvas({...a,libraryCategories:[]},x=>x));
});
