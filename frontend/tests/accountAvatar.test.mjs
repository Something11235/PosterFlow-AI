import { test } from "node:test";
import assert from "node:assert/strict";
import { avatarRequest } from "../src/lib/accountAvatar.js";

test("profile pictures use a private account route, keep session headers and handle reset", async t => {
  const headers = {Authorization:"Bearer fixture"};
  const image = new Blob(["picture"], {type:"image/webp"});
  const signal = new AbortController().signal;
  const calls = [];
  t.mock.method(globalThis,"fetch",async (url,options) => {
    assert.equal(url,"/api/account/avatar");
    assert.equal(options.headers.Authorization,headers.Authorization);
    assert.equal(options.cache,"no-store");
    assert.equal(options.signal,signal);
    calls.push(options.method);
    if (options.method === "GET") {
      return calls.length === 1 ? new Response(null,{status:204}) : new Response(image);
    }
    if (options.method === "PUT") {
      assert.equal(options.headers["Content-Type"],"image/webp");
      assert.equal(options.body,image);
    } else {
      assert.equal(options.body,undefined);
    }
    return Response.json({success:true});
  });
  assert.equal(await avatarRequest(headers,"GET",signal),null);
  assert.equal(await avatarRequest(headers,"PUT",signal,image),image);
  assert.equal(await (await avatarRequest(headers,"GET",signal)).text(),"picture");
  assert.equal(await avatarRequest(headers,"DELETE",signal),null);
  assert.deepEqual(calls,["GET","PUT","GET","DELETE"]);
  assert.equal(headers["Content-Type"],undefined);
});

test("HTML fallbacks and failed avatar changes cannot appear as saved", async t => {
  t.mock.method(globalThis,"fetch",async () => new Response("<html>"));
  await assert.rejects(avatarRequest({},"GET"),/无法显示/);
  await assert.rejects(avatarRequest({},"DELETE"),/未能同步/);
});
