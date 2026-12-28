const {create,run,assert,fs,root}=require('./base.cjs')
async function boot(b,extras=[]){
 await require('./bundle.cjs')('director',['document','store','render','archive','audio','plan','clock',...extras].map(n=>'lib/motion/'+n+'.js'))
 const {p}=await create(b)
 p.on('console',m=>{if(m.type()==='error')console.log('console',m.text().slice(0,200))})
 await p.goto(root+'/samples/six.png');await p.evaluate(async()=>{
  window.m=await import('/samples/director.js');
  window.doc=m.planMotion({prompt:m.DEMO_BRIEF})
 })
 return p
}
module.exports={boot}
