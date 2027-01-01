const {run,setup,assert}=require("./paid.cjs")
const base=require("./base.cjs")
const copy="PosterFlow AI 已完全开源至GitHub，如果帮到了你，请点一颗小小的Star，这对我们意义重大"
run(async b=>{
 for(const auth of [true,false]){
  const {p,go}=auth?await setup(b,1440):await base.create(b,1440)

  try{
   p.setDefaultTimeout(6500)
   await p.addInitScript(()=>localStorage.setItem("posterflow.theme.v1","aurora"))
   await go("home")
   const a=p.locator(".studio-github-support")
   await a.waitFor()
   await p.evaluate(()=>document.fonts.ready)
   for(const w of [1920,1600,1440,1366,1280,1200,1120,1040,1024,960,900,800,768,720,600,480,390,320]){
    await p.setViewportSize({width:w,height:860})
    await p.waitForTimeout(50)
    const r=await a.evaluate((e,copy)=>{
     const label=e.querySelector(".studio-source-full"),parent=e.parentElement
     const box=el=>el.getBoundingClientRect()
     const topbar=e.closest("header")
     return {full:e.innerText===copy,phone:box(label).height===0,lines:Math.round(box(label).height/parseFloat(getComputedStyle(label).lineHeight)),
      height:Math.round(box(topbar).height),overlap:box(e).right>box(parent.nextElementSibling).left+1||box(e).width>parent.clientWidth+1}
    },copy)
    if(w>=768){
     assert.ok(r.full&&!r.overlap&&r.lines<=(w>=1280?1:2)&&r.height<=56,JSON.stringify({auth,w,...r}))
    }else assert.ok(r.phone,"手机版仍应保留原文案")
    console.log(auth?"signed":"guest",w,r.lines,r.height)
    if(w===1440||w===1280||w===1024||w===390)await p.screenshot({path:__dirname+"/star-"+auth+"-"+w+".png",clip:{x:0,y:0,width:w,height:w<=760?180:70}})
   }
   if(!auth)console.log("current text",await a.innerText())
  }finally{await p.close()}
 }
})
