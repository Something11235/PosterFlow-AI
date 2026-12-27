import test from "node:test";
import assert from "node:assert/strict";
import { collectWorks, downloadCount, downloadFiles, downloadable, favoriteChanges, favoriteKey, filterWorks, headingFor, imageFavoriteId, readStars, statusFor, toggleFavorite, withAccountFavorites, workDay } from "../src/lib/myWorks.js";
import { cleanPromptHistory, HISTORY_PREVIEW_WINDOW_MS } from "../src/lib/promptHistory.js";

const now = Date.parse("2026-12-17T16:03:00Z");
const iso = age => new Date(now-age).toISOString();
const request = "aea62304-ad73-4480-b45e-01b39b61776d";
const base = { id:"job-1", prompt:"蓝色天空", created_at:iso(800000), request_id:request };
const file = { id:"image:"+request+":1", kind:"image", prompt:base.prompt, title:"天台", model:"Model-1", filename:"Blue.png", createdAt:iso(800000) };
const preview = { ...base, preview_count:1, preview_expires_at:iso(-60000) };
const works = overrides => collectWorks({ entries:[base], files:[], drafts:[], ...overrides }, now);
const filter = (rows, values, stars = new Set()) => filterWorks(rows, {query:"", ...values}, stars, now);

function mockFavorites(t) {
  const storage = new Map();
  const previous = globalThis.localStorage;
  t.after(() => { if (previous) globalThis.localStorage=previous; else delete globalThis.localStorage; });
  globalThis.localStorage = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  return storage;
}

test("work grouping uses owner-scoped task matches, never prompt text or timestamp", () => {
  const rows = works({entries:[base, {...base, id:"job-2", request_id:"other"}],files:[file]});
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.local).history.id, "job-1");
  assert.equal(rows.find(row => !row.local).history.id, "job-2");
  assert.equal(filter(rows,{scope:"history"}).length,2);
  assert.equal(filter(rows,{scope:"local"}).length,1);
  assert.equal(filter(rows,{scope:"starred"}, new Set(["history:image:job-1"]))[0].local.id, file.id);
  const [music] = works({entries:[{...base,kind:"music"}],files:[{...file,kind:"audio",id:"audio:"+request+":1"}]});
  assert.equal(music.type,"music");
  assert.equal(music.history.id,base.id);
});

test("temporary history keeps the entire group available when only one original is local", () => {
  const rows = works({entries:[{...preview,preview_count:3}],files:[file]});
  assert.equal(rows.length,2);
  const files = downloadFiles(rows,now);
  assert.equal(files.length,4);
  assert.deepEqual(files.filter(item=>item.temporary).map(item=>item.index),[0,1,2]);
  assert.equal(files.filter(item=>!item.temporary)[0].filename,file.filename);
});

test("single results share a favorite across comparison, history and local originals without changing download IDs", t => {
  mockFavorites(t);
  const id = imageFavoriteId(request);
  assert.equal(id,"file:image:"+request+":1");
  const [row] = works({entries:[preview]});
  const [archived] = works({entries:[preview],files:[file]});
  const [original] = works({entries:[],files:[file]});
  const [guest] = works({entries:[{...base, id:request, request_id:undefined}],guest:true});
  const other = {...preview, id:"job-2", request_id:"other"};
  const stars = toggleFavorite("one", readStars("one"), {id});
  assert.deepEqual(filter(works({entries:[preview,other]}),{scope:"starred"},stars),[row]);
  for (const result of [row, archived, original, guest]) {
    assert.deepEqual(filter([result],{scope:"starred"},stars),[result]);
  }
  assert.equal(downloadFiles([row], now)[0].id,preview.id);
  toggleFavorite("one", readStars("one"), archived);
  assert.equal(readStars("one").size,0);
  toggleFavorite("one", readStars("one"), row);
  assert.deepEqual(readStars("one"),new Set([id]));
  assert.equal(readStars("two").size,0);
  const old = new Set(["history:image:"+preview.id]);
  assert.deepEqual(filter([row],{scope:"starred"},old),[row]);
  assert.equal(toggleFavorite("one",old,row).size,0);
});

test("multi-image history favorites stay separate from individual outputs and old entries keep their keys", () => {
  for (const entry of [{...preview,preview_count:2}, {...base,parameters:{count:3}}]) {
    const rows = works({entries:[entry],files:[file]});
    assert.equal(rows.length,2);
    const group = filter(rows,{scope:"starred"},new Set(["history:image:"+entry.id]));
    assert.equal(group.length,1);
    assert.equal(group[0].history.id,entry.id);
    const local = filter(rows,{scope:"starred"},new Set([imageFavoriteId(request)]));
    assert.equal(local.length,1);
    assert.equal(local[0].local.id,file.id);
  }
  assert.equal(works({entries:[{...base,request_id:undefined}]})[0].id,"history:image:"+base.id);
  assert.equal(works({entries:[{...base,kind:"video"}]})[0].id,"history:video:"+base.id);
});

test("account favorites match media archive and server aliases in both directions and remove both once", () => {
  for (const [type, kind] of [["image","image"], ["music","audio"], ["video","video"]]) {
    const entries = [{...base, kind:type}];
    const origin = "file:"+kind+":"+request+":1";
    const history = "history:"+type+":"+base.id;
    for (const files of [[], [{...file, kind, id:origin.slice(5)}]]) {
      const rows = works({entries, files});
      for (const stars of [new Set([origin]), new Set([history]), new Set([origin,history])]) {
        const found = filter(withAccountFavorites(rows, stars), {scope:"starred"}, stars);
        assert.deepEqual(found, rows);
        assert.deepEqual(new Map(favoriteChanges(stars, found[0])), new Map([...stars].map(id => [id,false])));
      }
    }
  }
});

test("a single synced output can be previewed and downloaded without starring or downloading the whole group", () => {
  const entries = [{...preview,preview_count:4,parameters:{count:4}}];
  const ids = new Set(["file:image:"+request+":3"]);
  const rows = works({entries});
  const matches = filter(withAccountFavorites(rows, ids), {scope:"starred"}, ids);
  assert.equal(matches.length,1);
  assert.equal(matches[0].outputIndex,2);
  assert.equal(downloadCount(matches[0]),1);
  assert.deepEqual(downloadFiles(matches,now), [{id:base.id,count:4,index:2,temporary:true,gif:false}]);
  assert.equal(downloadable(matches[0],now+60000),false);
  assert.equal(downloadFiles(rows,now).length,4);
  assert.equal(withAccountFavorites(works({entries, files:[{...file,id:"image:"+request+":3"}]}), ids).length,2);
  const expired = withAccountFavorites(works({entries:[{...base,parameters:{count:4}}]}),ids);
  assert.ok(expired.find(item=>item.unavailable));
  assert.ok(expired.every(item=>!downloadable(item,now)));
});

test("missing synced works keep removable identifiers only and disappear when the real record loads", () => {
  const ids = new Set(["3d:"+request,"game:"+request,"canvas:"+request,"ppt:"+request,"audio:"+request,
    "file:audio:"+request+":2","history:image:"+request,"file:video:"+request+":1"]);
  const missing = withAccountFavorites([], ids);
  assert.equal(missing.length,ids.size);
  assert.deepEqual(new Set(missing.map(item=>item.type)), new Set(["3d","game","canvas","ppt","audio","music","image","video"]));
  for (const item of missing) {
    assert.ok(item.unavailable && !item.history && !item.draft && !item.audio && !item.prompt && !item.local);
    assert.equal(downloadable(item,now),false);
    assert.deepEqual(favoriteChanges(ids,item), [[item.id,false]]);
  }
  const rows = works({entries:[], drafts:[{type:"game", id:request, title:"归航", updatedAt:now}]});
  const hydrated = filter(withAccountFavorites(rows, ids), {scope:"starred", type:"game"}, ids);
  assert.deepEqual(hydrated,rows);
});

test("an expiring preview cannot be downloaded after its deadline or mistaken for a local file", () => {
  const [temp] = works({ entries:[preview] });
  assert.deepEqual(statusFor(temp, now),{text:"剩 1 分钟",tone:"urgent"});
  assert.equal(downloadable(temp,now),true);
  assert.equal(statusFor(temp, now+60000).tone,"expired");
  assert.throws(()=>downloadFiles([temp],now+60000),/过期/);
  const [local] = works({ entries:[preview], files:[file] });
  assert.equal(statusFor(local,now+60000).tone,"saved");
  const [guest] = works({entries:[preview],guest:true});
  assert.equal(downloadable(guest,now),false);
  const [old] = works({entries:[{...base, created_at:iso(HISTORY_PREVIEW_WINDOW_MS)}]});
  assert.equal(statusFor(old,now).tone,"expired");
});

test("filters combine Beijing dates, saved filename, model and project names", () => {
  const rows = works({ files:[file], drafts:[{id:"p",type:"ppt",title:"海岛蓝调",updatedAt:now}] });
  assert.equal(workDay(now),"2026-12-18");
  assert.equal(headingFor(now-800000, now),"昨天");
  assert.equal(filter(rows,{query:"BLUE model-1 天空",date:"2026-12-17",type:"image"}).length,1);
  assert.equal(filter(rows,{date:"2026-12-18",type:"image"}).length,0);
  assert.equal(filter(rows,{scope:"draft",query:"海岛"})[0].id,"ppt:p");
  assert.equal(downloadable(rows[0],now),false);
});

test("stars are owner-specific identifiers, tolerate malformed browser data and never copy prompts", t => {
  const storage = mockFavorites(t);
  const row = works({})[0];
  toggleFavorite("one", readStars("one"), row);
  assert.equal(readStars("one").has(row.id),true);
  assert.equal(readStars("two").size,0);
  assert.equal(storage.get(favoriteKey("one")),JSON.stringify([row.id]));
  toggleFavorite("one",readStars("one"),row);
  assert.equal(readStars("one").size,0);
  storage.set(favoriteKey("one"),"bad");
  assert.equal(readStars("one").size,0);
});

test("history passes only portable image controls and can use an existing image task without a new fetch", () => {
  const [row] = cleanPromptHistory([{...base, model:"old", parameters:{size:"portrait_3_4",resolution:"2K",count:1,endpoint:"private",custom_height:0,api_key:"private"}}],now);
  assert.deepEqual(row.parameters,{size:"portrait_3_4",resolution:"2K",count:1});
  assert.equal(row.request_id,request);
  const [found] = works({entries:[row],imageTasks:[{id:request, model:"new",status:"completed",parameters:{reference_count:2}}]});
  assert.equal(found.model,"new");
  assert.equal(found.history.parameters.resolution,"2K");
  assert.equal(found.history.parameters.reference_count,2);
});
