const {run,setup,assert}=require("./paid.cjs")
const cat="创作一张以《今晚有收获》为主题的治愈系手绘插画。使用网站模型列表中的第一个生图模型进行图像生成，模型原名以网站实际显示为准。画面主体为一只圆润可爱的奶白色小猫，坐在蓬松柔软的云朵边缘，垂着两只小脚，手持细细的鱼竿，钓起一颗散发暖黄色微光的五角星。小猫微笑凝望星星，眼睛里映着星光，神情天真而满足。背景为雾霾蓝与浅薰衣草紫渐变的梦幻夜空，点缀一弯月亮和疏落的细碎星光。采用温柔的儿童绘本手绘风格，结合透明水彩晕染、细腻彩铅笔触及自然纸张颗粒质感，以低饱和度卡龙色系为主，光影柔和，画面留白充足，传递安静、温暖、梦幻与幸福感。建议采用3:4竖版构图，单镜头、单幅静态画面，交付1张高清插画。避免写实摄影感、3D塑料质感、刺眼的高饱和色彩、复杂背景、文字、边框及水印。"
run(async browser=>{
  for(const mode of ["listed","specified","ambiguous","canvas","canvas-choice"]){
    const {p,btn,go,snap,calls}=await setup(browser,mode==="ambiguous"?390:1440)
    p.setDefaultTimeout(7500)
    try{
      await go("agent")
      const field=p.locator("#pa-goal:enabled")
      await field.waitFor()
      const canvas=mode.startsWith("canvas"),select=mode.endsWith("choice")||mode==="ambiguous"
      await field.fill(select?"帮我画一张云上钓星星的小猫，使用image，3:4 或 16:9":cat+(mode==="listed"?"":" 图片用 GPT Image 2.6 Flare"))
      await btn(canvas?"搭建画布":"查看方案").click()
      if(select){
        const box=p.locator(".pa-plan-question")
        await btn("GPT Image 2.6 Flare",box).click()
        await btn("3:4",box).click()
      }
      if(canvas){
        await btn("核对生成").click()
        const dialog=p.getByRole("dialog",{name:"核对画布生成清单"})
        await btn("确认生成",dialog).waitFor()
        const preview=await dialog.innerText()
        assert.match(preview,/1 项待生成/)
        assert.match(preview,/GPT Image 2.6 Flare/)
        assert.match(preview,/3:4/)
        assert.doesNotMatch(preview,/生成视频|Seedance/)
        await snap("image-node-review")
      }else{
        await btn("确认执行").waitFor()
        assert.equal(await p.locator('[data-tool=generate]').count(),1)
        await p.locator('[data-tool="generate"] summary').first().click()
        await p.locator('[data-tool="generate"]').getByText(/GPT Image 2\.6 Flare/).first().waitFor()
        const text=await p.locator('[data-tool="generate"]').innerText()
        assert.match(text,/GPT Image 2.6 Flare/)
        await snap("image-plan")
      }
      assert.equal(calls.filter(c=>c.headers["x-posterflow-agent"]||c.path==="/api/chat/messages"||c.path.endsWith("/generations")).length,0)
      console.log("OK",mode)
    }catch(e){
      console.log("FAILED",mode,(await p.locator("body").innerText()).slice(-520))
      await p.screenshot({path:__dirname+"/image-entry-error.png"})
      throw e
    }finally{await p.close()}
  }
})
