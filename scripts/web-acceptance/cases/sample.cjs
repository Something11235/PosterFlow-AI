const {run,product}=require('./agent.cjs')
const {example}=require('./board.cjs')
run(async b=>{
 const page=await b.newPage()
 await product(page)
 await example(page)
 await page.close()
})
