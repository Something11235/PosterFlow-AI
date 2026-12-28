import test from 'node:test';
import assert from 'node:assert/strict';

test('one theme preference controls the palette and backdrop, including other tabs and old settings', async t => {
  const tab = new EventTarget(), root = {dataset:{}}, storage = new Map();
  const color = {setAttribute:(name,value) => { color[name]=value; }};
  const local = {
    getItem:k=>storage.get(k)??null, setItem:(k,v)=>storage.set(k,v), removeItem:k=>storage.delete(k),
  };
  for (const [key,value] of Object.entries({
    window:tab, document:{documentElement:root,querySelector:()=>color}, localStorage:local,
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{ if(descriptor) Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]; });
  }

  const {themeKey,currentTheme,subscribeTheme,setTheme} = await import('../src/lib/theme.js');
  const oldKey = 'posterflow.backdrop.v1';
  function expectTheme(name) {
    assert.equal(currentTheme(),name);
    assert.deepEqual(root.dataset,{
      theme:name==='light'?'light':'dark', backdrop:name==='aurora'?'aurora':'original',
    });
    assert.equal(color.content,{dark:'#090d14',light:'#f1f5fa',aurora:'#0d1a35'}[name]);
  }
  function otherTab(key,newValue) {
    if (key===null) storage.clear();
    else if (newValue===null) storage.delete(key);
    else storage.set(key,newValue);
    tab.dispatchEvent(Object.assign(new Event('storage'),{key,newValue}));
  }

  expectTheme('aurora');
  otherTab(oldKey,'original');
  expectTheme('dark');
  otherTab(oldKey,null);
  expectTheme('aurora');
  const seen=[];
  const unsubscribe = subscribeTheme(()=>seen.push(currentTheme()));
  for (const value of ['light','aurora','dark']) {
    setTheme(value);
    expectTheme(value);
    assert.equal(storage.get(themeKey),value);
  }
  setTheme('unknown');
  otherTab('unrelated','light');
  assert.deepEqual(seen,['light','aurora','dark']);
  otherTab(oldKey,'aurora');
  expectTheme('aurora');
  otherTab(themeKey,'light');
  expectTheme('light');
  setTheme('dark');
  assert(!storage.has(oldKey));
  expectTheme('dark');
  otherTab(themeKey,'aurora');
  expectTheme('aurora');
  otherTab(themeKey,'dark');
  expectTheme('dark');
  otherTab(null,null);
  expectTheme('aurora');
  otherTab(oldKey,'bad-value');
  otherTab(themeKey,'bad-value');
  expectTheme('aurora');
  assert.deepEqual(seen.slice(3),['aurora','light','dark','aurora','dark','aurora']);
  unsubscribe();

  local.getItem = local.setItem = ()=>{throw new Error('Storage denied');};
  const privateTab = await import('../src/lib/theme.js?no-storage');
  assert.equal(privateTab.currentTheme(),'aurora');
  privateTab.setTheme('dark');
  assert.equal(privateTab.currentTheme(),'dark');
  assert.equal(root.dataset.backdrop,'original');
  assert.equal(seen.length,9);
});
