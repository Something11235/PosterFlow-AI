import test from 'node:test';
import assert from 'node:assert/strict';

test('theme starts dark independently of OS, persists explicit choices and follows other tabs', async t=>{
  const tab=new EventTarget();
  const root={dataset:{}};
  const storage=new Map();
  const color={setAttribute:(name,value)=>{color[name]=value;}};
  for(const [key,value] of Object.entries({
    window:tab,document:{documentElement:root,querySelector:()=>color},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
  })){
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{ if(descriptor) Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]; });
  }
  const {themeKey,currentTheme,subscribeTheme,toggleTheme}=await import('../src/lib/theme.js');
  assert.equal(currentTheme(),'dark');
  assert.equal(color.content,'#090d14');
  let updates=0;
  const unsubscribe=subscribeTheme(()=>updates++);
  toggleTheme();
  assert.equal(currentTheme(),'light');
  assert.equal(color.content,'#f1f5fa');
  assert.equal(storage.get(themeKey),'light');
  const sync=(key,newValue)=>tab.dispatchEvent(Object.assign(new Event('storage'),{key,newValue}));
  sync('other','dark');
  assert.equal(currentTheme(),'light');
  sync(themeKey,'dark');
  assert.equal(currentTheme(),'dark');
  sync(themeKey,'light');
  assert.equal(currentTheme(),'light');
  sync(null,null);
  assert.equal(currentTheme(),'dark');
  assert.equal(updates,4);
  unsubscribe();
  localStorage.setItem=()=>{throw new Error('no storage');};
  toggleTheme();
  assert.equal(currentTheme(),'light');
  assert.equal(updates,4);
});
