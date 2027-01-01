const {run,setup,assert}=require("./paid.cjs")

async function position(p){
 return p.evaluate(()=>{
  const get=s=>document.querySelector(s),rect=s=>get(s).getBoundingClientRect()
  const log=get(".pa-thread .chat-log"),r=log.getBoundingClientRect(),dock=rect(".pa-compose"),arrow=rect(".pa-fold")
  const phone=get(".studio-phone-dock")?.getBoundingClientRect()
  return {
    x:r.x+r.width/2,y:r.y+r.height/2,offset:log.scrollTop,height:r.height,
    top:dock.top,bottom:dock.bottom,center:Math.abs(arrow.left+arrow.width/2-dock.left-dock.width/2),
    gap:(phone?.height?phone.top:innerHeight)-dock.bottom,
    overlap:r.bottom>arrow.top+1||arrow.bottom>dock.top+1,
    shift:Math.abs(document.scrollingElement.scrollTop)+Math.abs(get(".studio-scroll").scrollTop)
  }
 })
}
function stable(a,b){
 assert(Math.abs(a.top-b.top)<1&&Math.abs(a.bottom-b.bottom)<1,"输入框跟随消息滚动")
 assert(!b.overlap&&b.center<1&&b.gap>=-1&&b.gap<=12&&b.shift===0,JSON.stringify(b))
}

run(async b=>{
 for(const [width,height,theme] of [[1792,1036,"aurora"],[1280,720,"dark"],[1024,768,"aurora"],[390,844,"light"],[320,650,"aurora"]]){
  const {p,go,btn,snap,calls,errors}=await setup(b,width)
  p.setDefaultTimeout(7500)
  try{
   await p.setViewportSize({width,height})
   await p.addInitScript(theme=>{
    if(window.top!==window.self)return
    localStorage.setItem("posterflow.theme.v1",theme)
    localStorage.setItem("posterflow.agent-chat.v1:"+window.__tester,JSON.stringify([{id:crypto.randomUUID(),turns:[
      {rid:crypto.randomUUID(),model:"fixture",text:"一段长回复",reply:"灯塔的光映在鲸的眼里。\n\n".repeat(80),format:"chat"}
    ]}]))
   },theme)
   await go("agent")
   const top=p.locator(".pa-top"),compose=p.locator("#pa-goal")
   await p.locator(".pa-intro").waitFor()
   assert.equal(await p.locator(".pa-fold").count(),0)
   await btn("历史记录",top).click()
   await p.locator('aside[aria-label="对话历史记录"]').getByText("一段长回复",{exact:true}).click()
   await p.locator(".chat-log .chat-prose").first().waitFor()
   await p.waitForTimeout(210)
   assert.equal(await p.locator(".pa-talk-title").count(),0)
   const actions=await top.evaluate(el=>[...el.querySelectorAll("button")].map(b=>b.getBoundingClientRect()).filter(r=>r.width))
   assert((await top.boundingBox()).height<64)
   for(let i=1;i<actions.length;i++)assert(actions[i-1].right<=actions[i].left+1,"顶栏控件发生重叠")
   const start=await position(p)
   assert(start.offset>300)
   // Wheel input goes to the isolated browser page, never the desktop.
   await p.mouse.move(start.x,start.y)
   await p.mouse.wheel(0,-420);await p.waitForTimeout(190)
   const middle=await position(p)
   assert(middle.offset<start.offset-180)
   stable(start,middle)
   await p.mouse.wheel(0,7000);await p.waitForTimeout(180)
   await p.mouse.wheel(0,800);await p.waitForTimeout(180)
   const end=await position(p)
   stable(start,end)
   assert(Math.abs(start.offset-end.offset)<=2)
   await btn("收起顶栏").click()
   const folded=await position(p)
   stable(start,folded)
   assert(folded.height>start.height)
   await btn("展开顶栏").click()
   await btn("制作工具").click()
   await p.locator(".pa-prefs>summary").click()
   await p.getByLabel("只用提供的素材").check()
   await btn("产品提案").click()
   await p.locator("#pa-conversation-tools").waitFor({state:"hidden"})
   assert.match(await compose.inputValue(),/产品|提案|澄音/)
   await compose.fill("再补一张星空插图")
   await btn("收起输入区").click()
   await btn("展开输入区").click()
   assert.equal(await compose.inputValue(),"再补一张星空插图")
   await btn("我的任务",top).click()
   await btn("返回",p.locator(".pa-library")).click()
   await compose.waitFor()
   stable(start,await position(p))
   await btn("新对话",top).click()
   await p.locator(".pa-intro").waitFor()
   assert.equal(await p.locator(".pa-fold").count(),0)
   assert.deepEqual(calls.filter(c=>c.method==="POST"&&c.path!=="/api/auth/session").map(c=>c.path),[])
   assert.deepEqual(errors,[])
   console.log("PASS",width,theme,"scroll",start.offset,middle.offset,end.offset,"gap",start.gap)
  }catch(e){await snap("dock-error");throw e}finally{await p.close()}
 }
})
