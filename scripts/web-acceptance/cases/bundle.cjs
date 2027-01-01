// Standalone browser probes for the real persistence and render modules.
// The case runner copies this file to artifacts/acceptance-*/ before running it.
const fs=require("node:fs")
const {resolve}=require("node:path")
const {pathToFileURL}=require("node:url")
const load=require("node:module").createRequire(resolve(__dirname,"../../frontend/package.json"))
module.exports=async function bundle(key,files) {
  const {rolldown}=await import(pathToFileURL(load.resolve("rolldown").replace(/\.cjs$/,".mjs")).href).catch(()=>load("rolldown"))
  const entry=resolve(__dirname,key+"-entry.js")
  fs.writeFileSync(entry,files.map(f=>"export * from "+JSON.stringify(f.startsWith("./")?f:"../../frontend/src/"+f)+";").join('\n'))
  const build=await rolldown({
    input:entry,
    plugins:[{
      // Logic-only probes use Rolldown directly. The full UI cases load styles
      // through Vite. Keep CSS side effects out of the standalone JS bundle.
      name:'bundled-urls',
      resolveId(id){
        if(id.endsWith(".css"))return '\0standalone-style'
        if(id==='node:fs/promises'||id.endsWith('?url'))return '\0asset'
      },
      load(id){
        if(id==='\0standalone-style')return 'export {}'
        if(id==='\0asset')return 'export default "unavailable-in-test"'
      }
    }],
    transform:{define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}}
  })
  try{
    const {output}=await build.generate({format:"es",minify:true,codeSplitting:false})
    fs.writeFileSync(resolve(__dirname,"samples",key+".js"),output[0].code)
  }finally{await build.close()}
}
