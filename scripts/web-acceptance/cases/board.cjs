const {create,run,fs,assert}=require('./base.cjs');
const six=async t=>{
 const {go,p,btn}=t;
 await go('canvas')
 await p.locator('.cc-templates-trigger').waitFor({state:'attached'});
 if(await p.locator('.cc-templates-trigger').isVisible())await btn('创作流程模板').click();
 else{await btn('我的项目').click();await btn('新建项目').click();await btn('使用创作流程模板').click()}
 await p.locator('.cw-template-option').click();await p.fill('#cc-template-brief','一副深蓝色耳机，从城市通勤的喧闹切到专注的独处时光。');
 await p.selectOption('select[name=ratio]','16:9');await btn('创建项目').click();
 await btn('使用六镜结构草稿').click();
 await p.locator('.cs-select-shot').last().waitFor()
};
const board=async p=>p.evaluate(async()=>{
 const db=await new Promise(res=>{const q=indexedDB.open('posterflow-creation-canvas');q.onsuccess=()=>res(q.result)});
 const rows=await new Promise(res=>{const q=db.transaction('projects').objectStore('projects').getAll();q.onsuccess=()=>res(q.result)});
 db.close();return rows.sort((a,b)=>b.updatedAt-a.updatedAt)[0]
});
async function example(p){
 const data=await p.evaluate(()=>{
  const c=document.createElement('canvas');c.width=1440;c.height=540;
  const x=c.getContext('2d');
  for(let i=0;i<6;i++){
   x.save();x.translate(480*(i%3)+240,270*Math.floor(i/3)+135);
   const g=x.createLinearGradient(-240,-135,235,135);g.addColorStop(0,['#e1eeff','#91aecc','#32496c','#1b375a','#091728','#bcdaee'][i]);g.addColorStop(1,['#86a1c4','#244771','#0b1729','#669dca','#39456d','#5c84aa'][i]);x.fillStyle=g;x.fillRect(-240,-135,480,270);
   x.rotate([.12,-.3,.48,0,-.08,-.2][i]);x.scale(...Array(2).fill([.78,.96,1.65,.9,1.25,.84][i]));
   x.lineWidth=21;x.strokeStyle='#112035';x.beginPath();x.arc(0,2,95,Math.PI,Math.PI*2);x.stroke();
   x.lineWidth=4;x.strokeStyle='#81aacc';x.beginPath();x.arc(0,2,101,3.28,6.2);x.stroke();
   for(const j of [-1,1]){x.save();x.translate(85*j,38);x.rotate(.22*j);const h=x.createLinearGradient(-31,0,31,0);h.addColorStop(0,'#091120');h.addColorStop(.35,'#3b5c86');h.addColorStop(.55,'#0c1426');h.addColorStop(1,'#233d67');x.fillStyle=h;x.beginPath();x.roundRect(-31,-61,62,122,24);x.fill();x.fillStyle='#7eb6d6';x.fillRect(-1,-46,2,92);x.restore()}
   x.restore();
  }
  return c.toDataURL().split(',')[1]
 })
 const path=__dirname+'/samples/six.png';fs.writeFileSync(path,Buffer.from(data,'base64'));return path
}
module.exports={six,board,example};
if(require.main===module)run(async b=>{
 for(const width of [1440,390,320]){
 const t=await create(b,width),{p,btn,posts,snap,errors}=t;
 try{
 await six(t)
 const path=await example(p);
 await p.getByText('分镜预览与切分',{exact:true}).click();
 const f=p.locator('.pf-frames');
 await f.locator('input[type=file]').setInputFiles(path)
 await f.locator('canvas').last().waitFor()
 const scroll=()=>f.evaluate(e=>e.scrollIntoView({block:'center'}))
 await scroll();await snap("07-split")
 await p.getByLabel('网格列').selectOption("2");
 assert.match(await f.innerText(),/第 5 格/);
 await btn('取消切分').click();
 assert.ok(!(await board(p)).storyboard.shots[0].frame)
 await p.getByLabel('网格列').selectOption("3")
 await f.locator('input[type=file]').setInputFiles(path)
 await f.locator('canvas').last().waitFor()
 const ids=(await board(p)).storyboard.shots.map(s=>s.id)
 await p.getByLabel('第 2 格绑定').selectOption(ids[2])
 await btn('确认绑定').click()
 await f.getByText(/已绑定 6 幅/).waitFor()
 assert.equal((await board(p)).storyboard.shots[2].frame.cell,2)
 await f.locator('.pf-strip button').nth(2).click()
 await btn('上移').click()
 await p.waitForTimeout(180)
 const after=await board(p);assert.equal(after.storyboard.shots[1].id,ids[2]);assert.equal(after.storyboard.shots[1].frame.cell,2)
 await p.getByLabel('分镜预览画幅').selectOption("9:16");await scroll();await snap("07-vertical")
 await f.locator('.pf-strip button').nth(2).click();await btn('只重绘第 3 镜').click();
 await btn('查看本次报价').click();assert.match(await f.innerText(),/1 张/)
 await btn('取消报价').click();assert.deepEqual(posts,[])
 await btn('撤销绑定').click();await p.waitForTimeout(220);assert.ok(!(await board(p)).storyboard.shots[2].frame)
 assert.deepEqual(errors,[])
 console.log(width,'OK 07')
 }catch(e){await snap('07-fail');console.log((await p.locator('body').innerText()).slice(0,450));throw e}finally{await p.close()}
 }
})
