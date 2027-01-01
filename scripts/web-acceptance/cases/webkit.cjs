// Run with run.py --suite webkit. This case also works with older Playwright
// versions, so it avoids addLocatorHandler and other recent harness APIs.
const {webkit} = require(process.env.PF_PLAYWRIGHT || "playwright");
const assert = require("node:assert/strict");
const origin = process.env.PF_FIXTURE;
const user = {id:"17e41026-9cc0-40d6-96d1-98686d9e780a", email:"tester@fixture.invalid",
  role:"authenticated", user_metadata:{}, app_metadata:{}};
const model = "gpt-6.3-astra", flash = "deepseek-v4.1-flash";
const answer = "我收到了这条问候。";

async function check(browser, mode, width, height) {
  const agent = mode === "agent", touch = width <= 1024;
  const page = await browser.newPage({serviceWorkers:"block", viewport:{width,height},
    isMobile:touch, hasTouch:touch, deviceScaleFactor:touch ? 2 : 1});
  page.setDefaultTimeout(15000);
  const posts = [], stops = [], polls = [], failures = [], assets = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  page.on("pageerror", error => failures.push(error.message));
  page.on("crash", () => failures.push("crash"));
  await page.addInitScript(({user, mode}) => {
    if (window.top !== window) return;
    localStorage.setItem("posterflow.usage-notice.accepted","2026-11-29.1");
    for (const id of [user.id,"guest"]) localStorage.setItem("posterflow_agent_guide_seen:"+id,"seen");
    localStorage.setItem("sb-testagent-auth-token", JSON.stringify({user, access_token:"fixture-only",
      refresh_token:"fixture-only",token_type:"bearer",expires_at:Math.floor(Date.now()/1000+3600)}));
    if (mode === "blocked") window.Worker = class extends Worker {
      constructor(url, options) {
        if (options?.name === "posterflow-context") throw new DOMException("Blocked","SecurityError");
        super(url, options);
      }
    };
  }, {user,mode});
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin !== origin || path.endsWith(".bin")) {
      failures.push("external or unexpected binary");
      return route.abort();
    }
    if (!path.startsWith("/api/")) {
      if (/contextWorker-|contextCodec-|o200k_base-/.test(path)) {
        assets.push(path);
        if (mode === "prestop") await gate;
        if (mode === "offline" || mode === "long") return route.abort();
        if (mode === "vocab" && path.includes("o200k_base-") &&
            !assets.some(name => name.includes("contextCodec-"))) return route.abort();
      }
      if (request.method() !== "GET") failures.push(path);
      return request.method() === "GET" ? route.continue() : route.abort();
    }
    const ok = json => route.fulfill({json});
    if (path === "/api/auth/session") return ok({success:true,user});
    if (path === "/api/auth/proxy/user") return ok(user);
    if (path.startsWith("/api/account/usage-notice/")) return ok({user_id:user.id,
      version:path.split("/").at(-1), accepted_at:new Date().toISOString()});
    if (path === "/api/account") return ok({success:true, profile:{id:user.id,username:"测试",status:"active"},
      credit_account:{balance:50}, balance:50});
    if (path === "/api/chat/config") return ok({models:[{id:model, label:"GPT-6.3 Astra",
      efforts:["high"], credits_per_million:{input:1,output:3}},
      {id:flash, label:"DeepSeek 4.1 Flash", efforts:["high"], credits_per_million:{input:1,output:2}}],
      default_model:model});
    if (path === "/api/generation-queue/poll" && mode === "queue") {
      polls.push(request.postDataJSON());
      return ok({state:"ready"});
    }
    if (path === "/api/chat/messages") {
      posts.push(request.postDataJSON());
      if (mode === "queue") {
        if (posts.length === 1) return route.fulfill({status:429,json:{code:"GENERATION_QUEUED",
          generation_submitted:false, ticket:"fixture", lane:"chat", ahead:0}});
        if (request.headers()["x-generation-ticket"] !== "fixture") failures.push("queue ticket");
      }
      if (mode === "stop") {
        await gate;
        return route.abort().catch(() => {});
      }
      const result = {success:true, status:"succeeded", reply:JSON.stringify({text:answer,sources:[]}),
        billing:{charged_credits:0}};
      if (mode === "stream") return route.fulfill({contentType:"application/x-ndjson",
        body:[{type:"delta",text:"我收到"},{type:"delta",text:"了这条问候。"},{type:"done",...result}]
          .map(event => JSON.stringify(event)+"\n").join("")});
      return ok(result);
    }
    if (path.startsWith("/api/chat/requests/") && path.endsWith("/stop")) {
      stops.push(path);
      return ok({stop_requested:true});
    }
    if (request.method() !== "GET") failures.push(path);
    return ok({success:true, configured:true, platform_configured:true, announcements:[],
      ids:[], models:[], items:[], jobs:[]});
  });
  try {
    await page.goto(origin+"/?area="+(agent ? "agent" : "chat"), {waitUntil:"domcontentloaded"});
    const box = page.locator(agent ? "#pa-goal" : 'textarea[aria-label="输入消息"]');
    const button = name => page.getByRole("button",{name,exact:true});
    const send = button("发送消息");
    const message = mode === "long" ? "内容".repeat(12100) : "你好";
    if (mode === "flash") {
      await page.getByRole("combobox",{name:"对话模型",exact:true}).click();
      await page.locator('dialog[open] button.mp-option[data-model="'+flash+'"]').click();
    }
    await box.fill(message);
    if (mode === "attachment") {
      await page.locator('.chat-actions input[type="file"]').setInputFiles({
        name:"brief.txt", mimeType:"text/plain", buffer:Buffer.from("测试附件里的海岛")});
      await page.locator(".chat-attachment-list button").first().waitFor();
    }
    if (mode === "stream") {
      for (const options of [{isComposing:true},{keyCode:229},{repeat:true}]) {
        await box.dispatchEvent("keydown", {key:"Enter", code:"Enter", bubbles:true, ...options});
      }
      await box.press("Shift+Enter");
      assert.equal((await box.inputValue()).trim(), message);
      await box.fill(message);
      assert.equal(posts.length, 0);
    }
    await send.scrollIntoViewIfNeeded();
    const pos = await send.boundingBox();
    assert(pos && pos.x >= -1 && pos.x+pos.width <= width+1, "send button clipped");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1), "horizontal overflow");
    if (touch) assert(await box.evaluate(e => parseFloat(getComputedStyle(e).fontSize) >= 16), "mobile input size");
    const sent = mode === "stop" && page.waitForRequest(origin+"/api/chat/messages");
    if (mode === "stream") await box.press("Enter");
    else if (touch) await send.tap();
    else await send.click();
    if (mode === "long") {
      await page.getByText(/无法计算本轮|暂时无法核对|分词组件|无法核对本轮/).first().waitFor();
      assert.equal(await box.inputValue(), message);
    } else if (mode === "prestop") {
      await page.getByText("正在准备消息").waitFor();
      await button("停止生成").click();
      release();
      assert.equal(await box.inputValue(), message);
      await page.getByText("已停止准备，消息未发送。").waitFor({timeout:3000});
      await page.waitForTimeout(300);
      assert.deepEqual(stops, []);
    } else if (mode === "stop") {
      await sent;
      await button("停止生成").click();
      await page.getByText(/已停止生成/).first().waitFor();
      await page.waitForTimeout(250);
      assert.deepEqual(stops, ["/api/chat/requests/"+posts[0].request_id+"/stop"]);
    } else {
      await page.getByText(answer).first().waitFor();
    }
    if (mode === "queue") {
      assert.deepEqual(polls,[{ticket:"fixture",lane:"chat"}]);
      assert.equal(posts.length,2);
      assert.deepEqual(posts[0],posts[1]);
    } else assert.equal(posts.length, mode === "long" || mode === "prestop" ? 0 : 1);
    if (posts.length) {
      assert.equal(posts[0].model, mode === "flash" ? flash : model);
      assert(JSON.stringify(posts[0]).includes(message));
      if (mode === "attachment") assert(JSON.stringify(posts[0]).includes("测试附件里的海岛"));
    }
    if (mode === "blocked" || mode === "vocab") assert(assets.some(name => name.includes("contextCodec-")));
    assert.deepEqual(failures, []);
    console.log("OK", browser.version(), mode, width, height, "posts", posts.length);
  } finally {
    release();
    await page.close();
  }
}

async function run(cases) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await webkit.launch({headless:true});
  try {
    for (const entry of cases) {
      try { await check(browser, ...entry); }
      catch (error) { console.error("FAIL", browser.version(), ...entry, error.message.slice(0,300)); process.exitCode=1; }
    }
  } finally { await browser.close(); }
}

const suite = [["ok",1440,900], ["stream",1440,900], ["blocked",390,844], ["vocab",820,1180],
  ["offline",320,568], ["long",390,844], ["attachment",820,1180], ["prestop",1440,900], ["stop",1440,900], ["agent",390,844],
  ["flash",1440,900], ["queue",390,844]];
if (require.main === module) run(suite).catch(error => {console.error(error);process.exitCode=1;});
module.exports = {run, suite};
