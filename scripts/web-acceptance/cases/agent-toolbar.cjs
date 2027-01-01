// Agent toolbar panels use a native dialog. Always wait for closure before
// interacting with the composer, which stays mounted behind the modal.
const assert=require('node:assert/strict')
const tools="添加附件和工具",models="模型与思考设置"
async function openPanel(p,label){
 const compose=p.locator(".pa-compose")
 await compose.locator('button[aria-label="'+label+'"]').click()
 const panel=compose.locator("dialog:modal")
 await panel.waitFor()
 return panel
}
async function dismiss(p,panel){
 await p.keyboard.press("Escape")
 await panel.waitFor({state:"hidden"})
}
async function attachFile(p,label,file){
 const panel=await openPanel(p,tools)
 const [picker]=await Promise.all([
  p.waitForEvent("filechooser"),
  panel.getByRole("button",{name:label,exact:true}).click()
 ])
 await picker.setFiles(file)
 await panel.waitFor({state:"hidden"})
}
async function checkDefaultModel(p){
 const panel=await openPanel(p,models)
 await panel.getByRole("combobox",{name:"对话模型",exact:true}).filter({hasText:"GPT-6.3 Astra"}).waitFor({timeout:4000})
 await dismiss(p,panel)
}
async function checkCreationMenu(p,scope,label){
 const trigger=scope.locator('button[data-agent="model"]')
 const panel=scope.locator('dialog[data-tray="model"]')
 await trigger.waitFor()
 assert.equal(await trigger.getAttribute("aria-expanded"),"false")
 await trigger.click()
 await panel.getByRole("combobox",{name:label,exact:true}).waitFor()
 if(label==="生成模型")await panel.getByLabel("思考强度",{exact:true}).waitFor()
 const review=panel.getByRole("switch",{name:"持续模式",exact:true})
 await review.waitFor()
 assert.equal(await review.getAttribute("aria-checked"),"false")
 await dismiss(p,panel)
 assert.equal(await trigger.getAttribute("aria-expanded"),"false")
}
module.exports={tools,models,openPanel,dismiss,attachFile,checkDefaultModel,checkCreationMenu}
