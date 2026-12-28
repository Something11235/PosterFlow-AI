import {useRef,useState,createElement} from '../../frontend/node_modules/react/index.js'
import {createRoot} from '../../frontend/node_modules/react-dom/client.js'
import useAssistant from '../../frontend/src/components/useCanvasTextAssistant.js'
import {createCanvasProject,loadCanvasProject} from '../../frontend/src/lib/creationCanvasProject.js'
import {shortFilmProject,applyShortFilmShots} from '../../frontend/src/lib/canvasShortFilm.js'
import {scopedTextInput,applyCanvasEdit} from '../../frontend/src/lib/canvasAssistant.js'
import {canvasTaskRows} from '../../frontend/src/lib/localCenter.js'
export async function mount(){
 const owner='qa-user'
 const initial=await createCanvasProject(owner,applyShortFilmShots({nodes:[],edges:[],...shortFilmProject({name:'unshared',brief:'private',style:'',ratio:'16:9'})}))
 const ref={current:initial},ctx={current:{authenticated:true,authHeaders:{}}},refresh={current:()=>{}},queuedWrites={current:Promise.resolve()}
 const report=()=>{}
 let active
 function Component(){
  const [project,set]=useState(initial)
  const receive=useRef(value=>{ref.current=value;set(value)}).current
  active=useAssistant({owner,project,projectRef:ref,contextRef:ctx,queuedWrites,receive,report,login:report,refresh})
  return createElement('span',null,project.id)
 }
 const div=document.body.appendChild(document.createElement('div'))
 const app=createRoot(div);app.render(createElement(Component))
 const wait=()=>new Promise(r=>setTimeout(r,110))
 await wait()
 await active.start(scopedTextInput(initial,{instruction:'仅将第三镜改成特写'}))
 await wait()
 const id=ref.current.textRequest.id,now=Date.now
 Date.now=()=>now()+18000
 try{
  await active.query()
  await wait()
  if(!active.missing)throw Error('not_found did not unlock retry')
  await Promise.all([active.retry(),active.retry()])
  await wait()
 }finally{Date.now=now}
 const proposal=ref.current.textProposal
 if(!proposal)throw Error('result missing')
 await active.apply(p=>applyCanvasEdit(p,{...proposal.input.scopedEdit,after:proposal.text}),true)
 const work=await loadCanvasProject(owner,initial.id)
 app.unmount()
 return {id,rows:canvasTaskRows(work),camera:work.storyboard.shots[2].camera,billing:work.textReceipt.billing}
}
