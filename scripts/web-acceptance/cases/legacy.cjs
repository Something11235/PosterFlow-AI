const {run,create,fs,assert}=require('./base.cjs')
const {download}=require('./director-ui.cjs')
const source=`// 《潮汐测试》
// @duration:5
// @music:none
ctx.fillStyle="#0b1b34";ctx.fillRect(0,0,w,h);
const x=(.16+progress*.68)*w,y=.51*h;
for(let a=0;a<20;a++){
 ctx.beginPath();ctx.arc(x,y,h*(a+1)*.04,0,Math.PI*2);ctx.lineWidth=2;ctx.strokeStyle="rgba(116,191,238,.44)";ctx.stroke();
}
ctx.fillStyle="#d2f1fa";ctx.beginPath();ctx.arc(x,y,.15*h,0,Math.PI*2);ctx.fill();
ctx.font="bold "+h*.055+"px sans-serif";ctx.fillText("潮 汐   /   05",w*.07,h*.86);`
const v1={format:"posterflow-motion-1",source,prompt:"",images:[],ratio:'16:9',fps:30,duration:5,bpm:120,music:'none',effort:'auto'}
const origin=__dirname+'/17-legacy.pfvideo.json';fs.writeFileSync(origin,JSON.stringify(v1))
run(async b=>{
const {p,go,snap,btn,errors,posts}=await create(b)
try{
 await go('video&videoMode=code')
 await p.locator('.cv-files input[type=file]').setInputFiles(origin)
 await btn("导出视频").waitFor()
 await p.waitForTimeout(1100);await snap('17-v1')
 await download(p,btn("导出视频"),"17-v1.mp4",90000);
 await btn("另存为独立镜头").click()
 await p.getByText(/共 150 帧/).waitFor()
 await p.locator('.mv-strip img').first().waitFor()
 await snap("17-v1-copy")
 await btn("返回代码视频").click()
 await btn("导出视频").waitFor()
 await download(p,btn("下载工程"),"17-reopened.pfvideo.json")
 assert.equal(JSON.parse(fs.readFileSync(__dirname+'/17-reopened.pfvideo.json')).source,source)
 assert.deepEqual(posts,[]);assert.deepEqual(errors,[])
}catch(e){console.log((await p.locator("body").innerText()).slice(-800));throw e}
})
