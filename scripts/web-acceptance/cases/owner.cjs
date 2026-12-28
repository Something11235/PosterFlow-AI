const {create,run,assert,root}=require("./base.cjs")
run(async b=>{
 await require('./bundle.cjs')('asset',['lib/personalAssets.js','lib/creativeRecipe.js','lib/creativeStore.js','lib/creationCanvasProject.js'])
 const {p}=await create(b);p.on('console',m=>{if(m.type()==="error")console.log(m.text().slice(0,150))});await p.goto(root+'/samples/six.png');
 const result=await p.evaluate(async ()=>{
  const a=await import('/samples/asset.js')
  const blob=await fetch('/samples/six.png').then(r=>r.blob())
  const item=await a.saveAsset("A",{category:"character",title:"耳机"},new File([blob],"six.png"))
  const link=a.assetLink(item,item.versions[0])
  const recipe=await a.saveRecipe("A",a.recipeData({prompt:"@图1 测试",model:"gpt-image-2.6-flare",billingMode:"platform",refs:[link]},"我的配方"))
  const copied=await a.saveRecipe("B",a.importRecipe(JSON.stringify(a.recipeData(recipe,recipe.title,{portable:true}))))
  const pack=await a.backupAsset(item);
  await a.deleteRecord("A","asset",item.id)
  const absent=await a.resolveRecipe("A",recipe)
  await a.restoreAsset("A",pack)
  const relinked=await a.resolveRecipe("A",recipe)
  return [absent[0],relinked[0].size===blob.size, (await a.myAssets("B")).length, (await a.resolveRecipe("B",copied))[0],
    (await a.resolveRecipe("B",recipe))[0],(await a.myAssets("A"))[0].id===item.id]
 })
 console.log(result);assert.deepEqual(result,[null,true,0,null,null,true])
})
