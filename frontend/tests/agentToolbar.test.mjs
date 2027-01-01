import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {createServer} from "vite";
import {toolbarPosition} from "../src/components/agent/toolbarPosition.js";

test("Agent menus reserve the space above the button and scroll there as content grows",()=>{
  const box={top:370,bottom:406,left:100,right:136};
  const view={width:1024,height:800};
  const style=toolbarPosition(box,view,352,"left");
  assert.deepEqual(style,{
    width:"352px",left:"100px",top:"auto",bottom:"calc(100% - 362px)",maxHeight:"354px",
  });
  // The button does not move when the visual viewport gains space below it.
  assert.deepEqual(toolbarPosition(box,{...view,height:1000},352,"left"),style);
});

test("A high toolbar opens below without overflowing a shifted mobile viewport",()=>{
  const view={offsetLeft:20,offsetTop:90,width:320,height:400};
  assert.deepEqual(toolbarPosition({top:110,bottom:146,left:50,right:86},view,352,"right"),{
    width:"304px",left:"28px",top:"154px",bottom:"auto",maxHeight:"328px",
  });
  const upper=toolbarPosition({top:530,bottom:566,left:305,right:341},view,260,"right");
  assert.equal(upper.left,"72px");
  assert.equal(upper.bottom,"calc(100% - 482px)");
  assert.equal(upper.maxHeight,"384px");
});

test("Even a very short viewport keeps the menu reachable",()=>{
  const style=toolbarPosition({top:66,bottom:102,left:10,right:46},{width:320,height:168},352,"left");
  assert.equal(style.top,"8px");
  assert.equal(style.bottom,"auto");
  assert.equal(style.maxHeight,"152px");
});

test("Agent web toolbar separates assets, permissions, budget and the model without a download entry",async t=>{
  const vite=await createServer({
    root:fileURLToPath(new URL("..",import.meta.url)),configFile:false,logLevel:"error",
    server:{middlewareMode:true,watch:null,ws:false},optimizeDeps:{noDiscovery:true,include:[]},appType:"custom",
  });
  t.after(()=>vite.close());
  const {default:Toolbar}=await vite.ssrLoadModule("/src/components/agent/AgentToolbar.jsx");
  function render(automatic=false,budget=""){
    const html=renderToStaticMarkup(h(Toolbar,{
      upload:()=>{},webReference:automatic?null:h("button",null,"联网搜索"),
      modelName:"示例模型",effortName:automatic?null:"高",persistent:!automatic&&h("span",null,"持续模式"),
      goal:"",pickers:()=>null,access:{automatic,budget,change:()=>{}},
    }));
    assert.doesNotMatch(html,/<dialog[^>]+open=""/);
    return {html,bar:html.replace(/<dialog[^>]*>[\s\S]*?<\/dialog>/g,"")};
  }
  for(const auto of [false,true]){
    const {html,bar}=render(auto);
    assert.doesNotMatch(html,/Blender|启动器|仅预览|本机工具|连接本机文件夹|管理工具|下载客户端/);
    assert.doesNotMatch(bar,/lucide-zap|pa-bolt/);
    assert.match(bar,auto?/lucide-shield-check/:/lucide-shield-question/);
    const menu=html.match(/<dialog[^>]*data-tray="permissions"[^>]*>([\s\S]*?)<\/dialog>/)?.[1];
    assert.ok(menu);
    assert.doesNotMatch(menu,/Blender|自动建模/i);
    assert.match(menu,/如何批准 Agent 的操作.*了解更多/);
    assert.match(menu,/请求批准.*确认后再制作/);
    assert.match(menu,/完全访问.*自动执行已授权的任务/);
    assert.equal((menu.match(/lucide-check\b/g)||[]).length,1);
    const selected=menu.match(/<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/)?.[1];
    assert.ok(selected?.includes(auto?"完全访问":"请求批准")&&selected.includes("lucide-check"));
    assert.match(menu,/扣除积分/);
  }
  const {html,bar}=render(false);
  assert.match(bar,/添加附件和工具.*请求批准.*本次制作积分上限设置.*示例模型.*高/);
  assert.doesNotMatch(bar.replace(/<[^>]*>/g,""),/添加对话附件|添加制作附件|联网搜索|Blender|持续模式|管理工具/);
  assert.match(bar,/title="示例模型 · 思考 · 高 · 持续模式"/);
  assert.match(html,/添加对话附件.*联网搜索.*添加制作附件/);
  assert.match(html,/data-tray="model".*持续模式/);
  assert.match(html,/title="积分上限 · 不限"/);
  const automatic=render(true,"10");
  assert.match(automatic.bar,/完全访问.*积分上限 · 10 积分.*示例模型/);
  assert.match(automatic.html,/添加制作附件/);
  assert.doesNotMatch(automatic.html,/添加对话附件|联网搜索|持续模式/);
});

test("Creation tools put persistence inside the model menu and respect each billing mode",async t=>{
  const vite=await createServer({
    root:fileURLToPath(new URL("..",import.meta.url)),configFile:false,logLevel:"error",
    server:{middlewareMode:true,watch:null,ws:false},optimizeDeps:{noDiscovery:true,include:[]},appType:"custom",
  });
  t.after(()=>vite.close());
  const {default:Menu}=await vite.ssrLoadModule("/src/components/CreationModelMenu.jsx");
  function render(props){
    const html=renderToStaticMarkup(h(Menu,{
      label:"生成模型",model:"example",options:[{label:"示例模型",value:"example"}],
      effort:"high",efforts:["low","high"],plan:{budget:10},setPlan:()=>{},...props,
    }));
    const [,trigger,dialog]=html.match(/^([\s\S]*?)(<dialog[\s\S]*?<\/dialog>)/);
    assert.match(trigger,/data-agent="model"/);
    assert.doesNotMatch(trigger,/role="switch"|chat-persistent/);
    assert.match(dialog,/data-tray="model"/);
    return {trigger,dialog};
  }
  const platform=render();
  assert.match(platform.trigger,/示例模型.*lucide-infinity/);
  assert.match(platform.dialog,/role="combobox".*思考强度.*role="switch".*持续模式积分上限/);
  const own=render({custom:{label:"自己的模型",open:()=>{}}});
  assert.match(own.dialog,/自己的模型.*role="switch".*自带 API/);
  assert.doesNotMatch(own.dialog,/思考强度|持续模式积分上限/);
  const locked=render({disabled:true,planDisabled:true});
  assert.match(locked.dialog,/role="switch"[^>]*disabled/);
  const history=render({setPlan:null});
  assert.doesNotMatch(history.dialog,/role="switch"/);
  assert.doesNotMatch(history.trigger,/lucide-infinity/);
});
