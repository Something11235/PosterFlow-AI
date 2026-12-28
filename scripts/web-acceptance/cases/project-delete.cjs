const {create,run,assert}=require("./base.cjs")
const {six,board,example}=require("./board.cjs")

async function snapshot(p,action="read"){
  return p.evaluate(async action=>{
    const read=q=>new Promise((ok,bad)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>bad(q.error)})
    const db=await read(indexedDB.open("posterflow-creation-canvas"))
    const tx=db.transaction(["projects","assets","lastProject"],"readwrite")
    const projects=tx.objectStore("projects"), assets=tx.objectStore("assets")
    const id=await read(tx.objectStore("lastProject").get("guest"))
    const current=await read(projects.get(["guest",id]))
    const state=await read(projects.index("owner").getAll("guest"))
    if(action==="other"){
      await read(projects.add({...current,owner:"other"}))
      const original=(await read(assets.index("project").getAll(["guest",id])))[0]
      await read(assets.add({...original,owner:"other"}))
    }
    if(action==="edit"||action==="pending"||action==="clear"){
      const next={...current,revision:current.revision+1}
      if(action==="pending")next.textRequest={id:"demo",status:"pending"}
      if(action==="clear")delete next.textRequest
      await read(projects.put(next))
    }
    const keys=await read(assets.getAllKeys())
    const other=await read(projects.index("owner").count("other"))
    db.close()
    return {id,ids:state.map(row=>row.id),keys,other,recent:JSON.parse(localStorage.getItem("posterflow.recent.1:guest")).entries.map(r=>r.id)}
  },action)
}

run(async browser=>{
  for(const width of [1440,390,320]){
    const t=await create(browser,width),{p,btn,snap,go,errors,posts}=t
    const list=()=>btn("我的项目").click()
    const remove=name=>btn("删除项目 "+name).click()
    const confirm=()=>btn("确认删除").click()
    const ready=()=>p.locator(".cc-project-dialog").waitFor({state:"detached"})
    try{
      await six(t)
      const file=await example(p)
      await btn("打开项目素材库").click()
      await btn("新建素材").click()
      await p.getByPlaceholder("例如，主角雨衣").fill("未删除的个人副本")
      await p.locator(".cl-new input[type=file]").setInputFiles(file)
      await btn("保存当前版本到我的资产").click()
      await p.getByText(/已保存到我的资产/).first().waitFor()
      const current=await board(p),original=await snapshot(p,"other")
      assert.equal(original.ids.length,2);assert.ok(original.keys.length>=2)
      await list();await snap("delete-list")
      await remove(current.name);await snap("delete-confirm")
      assert.equal(await btn("取消").evaluate(e=>e===document.activeElement),true)
      await p.keyboard.press("Escape")
      assert.equal(await btn("删除项目 "+current.name).evaluate(e=>e===document.activeElement),true)
      assert.deepEqual(await snapshot(p),original)
      await remove(current.name);await snapshot(p,"edit");await confirm()
      await p.getByText(/内容已变化/).first().waitFor()
      assert.deepEqual(await snapshot(p),original)
      await remove(current.name);await snapshot(p,"pending");await confirm()
      await p.getByText(/还有未结束的任务/).first().waitFor()
      assert.deepEqual(await snapshot(p),original)
      await snapshot(p,"clear")
      await btn("关闭项目窗口").click()
      await list();await remove("我的分镜项目");await confirm();await ready()
      const kept=await snapshot(p)
      assert.deepEqual(kept.ids,[current.id]);assert.equal(kept.id,current.id)
      assert.deepEqual(kept.keys,original.keys)
      await list();await btn("新建项目").click()
      await p.getByPlaceholder("输入项目名称").fill("保留的项目")
      await btn("保存",p.locator(".cc-project-dialog")).click()
      await ready()
      const second=(await snapshot(p)).id
      await list();await btn(current.name,p.locator(".cc-project-dialog")).click();await ready()
      await list();await remove(current.name);await confirm();await ready()
      const after=await snapshot(p)
      assert.deepEqual(after.ids,[second]);assert.equal(after.id,second)
      assert.equal(after.other,1);assert.equal(after.keys.length,1);assert.equal(after.keys[0][0],"other")
      assert.ok(!after.recent.includes(current.id))
      await go("canvas")
      await p.locator(".cc-heading").getByText("保留的项目").waitFor()
      await list();await remove("保留的项目")
      await p.getByText(/这是最后一个项目/).waitFor()
      await confirm();await ready()
      const blank=await snapshot(p)
      assert.equal(blank.ids.length,1);assert.notEqual(blank.id,second)
      await go("materials")
      await p.getByText(/我的资产 · 跨项目/).click()
      await p.getByLabel("删除资产 未删除的个人副本").waitFor()
      assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
      console.log("delete PASS",width)
    }catch(e){await snap("delete-fail");throw e}finally{await p.close()}
  }
})
