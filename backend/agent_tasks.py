"""Authoritative, bounded task checkpoints. No prompts, private media, URLs or API keys."""
from __future__ import annotations

import copy
import json
import re
import time
import uuid
from pathlib import Path

CATALOG = json.loads(Path(__file__).with_name("agent_catalog.json").read_text(encoding="utf-8"))
MAX_UNITS = 99_999_999_999
POLICIES = {"onlyPlan", "uploadsOnly", "noVoice", "noScore", "free", "allowCustom", "allowWeb"}
LOCAL = {"local", "device"}
INPUT_TYPES = {"text", "image", "audio", "video", "recipe", "character", "document", "srt", "mask", "project"}
OUTPUT_TYPES = {kind for item in CATALOG.values() for kind in item["outputs"]}
PLAN_ONLY = {"web", "extract", "brief", "copy", "outline", "library", "recipe", "plan", "write", "search", "role", "dialogue", "pptCoach", "pptOutline", "canvasPrompt"}
EXTERNAL_MEDIA = {"movie", "animate", "ends", "videoReference", "extend", "videoEdit", "draft", "finalVideo", "continueVideo", "generate", "reference", "inpaint", "compare", "mjVariation", "mjReroll", "mjUpscale", "mjCreative", "song",
                  "inspo", "adapt", "score", "foley", "search", "web"}


class TaskError(Exception):
    def __init__(self, message, code="AGENT_INVALID", status=400):
        super().__init__(message)
        self.code = code
        self.status = status


def check(value, message="请核对步骤参数和本次授权。", code="AGENT_INVALID", status=400):
    if not value:
        raise TaskError(message, code, status)


def uid(value):
    try:
        check(isinstance(value, str) and str(uuid.UUID(value)) == value)
    except (TypeError, ValueError):
        raise TaskError("任务或请求编号不正确。") from None
    return value


def integer(value, upper=MAX_UNITS):
    check(type(value) is int and 0 <= value <= upper)
    return value


def references(rows, *, outputs=False):
    check(isinstance(rows, list) and len(rows) <= (120 if outputs else 24))
    total, seen = 0, set()
    for item in rows:
        check(isinstance(item, dict) and set(item) == {"id", "kind", "size", "hash"})
        key = uid(item["id"])
        check(key not in seen and integer(item["size"], 512*1024*1024) > 0)
        total += item["size"]
        seen.add(key)
        check(isinstance(item["hash"], str) and re.fullmatch("[0-9a-f]{64}", item["hash"]))
        check(isinstance(item["kind"], str) and item["kind"] in (OUTPUT_TYPES if outputs else INPUT_TYPES))
    check(outputs or total <= 128*1024*1024, "附件总量过大。")
    return seen


def validate_step(step, policy, files, prior, seen, requests):
    fields = {"id", "rid", "tool", "version", "model", "source", "limit", "refs", "deps",
              "locked", "allowUpload", "status", "outputs", "binding"}
    if isinstance(step, dict) and step.get("tool") == "personalVoice":
        fields.add("voiceGrant")
        check(isinstance(step.get("voiceGrant"), str) and re.fullmatch("[0-9a-f]{64}", step["voiceGrant"]),
              "缺少本次个人音色授权。", "AGENT_SCOPE", 403)
    check(isinstance(step, dict) and set(step) == fields)
    sid, rid = uid(step["id"]), uid(step["rid"])
    check(sid not in seen and rid not in requests, "重复的步骤或请求号。")
    name = step["tool"]
    check(isinstance(name, str) and name in CATALOG, "计划使用了未登记的工具。")
    spec = CATALOG[name]
    check(integer(step["version"]) == spec["version"])
    check(type(step["locked"]) is bool and type(step["allowUpload"]) is bool)
    for key, allowed in (("deps", seen), ("refs", files)):
        ids = step[key]
        check(isinstance(ids, list) and len(ids) <= 36 and all(uid(key) in allowed for key in ids)
              and len(ids) == len(set(ids)), "包含未选择的素材或无效依赖。", "AGENT_SCOPE", 403)
    seen.add(sid)
    requests.add(rid)
    runner, source, model, limit = spec["runner"], step["source"], step["model"], integer(step["limit"])
    check(isinstance(model, str) and isinstance(source, str))
    check(isinstance(step["binding"], str) and (step["binding"] == "" if runner in LOCAL else
          re.fullmatch("[0-9a-f]{64}", step["binding"])), "请重新核对本步骤的资料授权。")
    check(not policy["onlyPlan"] or name in PLAN_ONLY)
    check(not policy["uploadsOnly"] or name not in EXTERNAL_MEDIA)
    check(not policy["noVoice"] or name not in {"speech", "voice", "personalVoice", "soundReference", "dub"})
    check(not policy["noScore"] or name not in {"score", "foley", "song", "adapt", "inspo", "sound", "photoSound"})
    if name == "search":
        check(not step["refs"] and not step["deps"] and source == "platform", "联网检索不发送附件。", "AGENT_SCOPE", 403)
        check(policy["allowWeb"], "本次尚未允许联网搜索。", "AGENT_SCOPE", 403)
    if runner in LOCAL:
        check(source == "local" and not limit and not model)
    elif runner == "web":
        check(source == "public" and not limit and not model and policy["allowWeb"] and not policy["free"])
    else:
        check(not policy["free"] and (not step["refs"] and not step["deps"] or step["allowUpload"]), "这一步缺少资料发送授权。", "AGENT_SCOPE", 403)
        check(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}", model) and
              not model.startswith(("sk-", "sb_secret-")) and "://" not in model, "请选择已配置的模型。")
        check((source == "platform" and limit > 0) or
              (source == "own_key" and not limit and policy["allowCustom"] and runner not in ("tts", "ppt", "canvasAI")
               and name not in {"sceneAI", "gameAI", "pageAI"}))
        if runner in ("chat", "ppt", "canvasAI") and source == "platform":
            check(100 <= limit <= 1000000, "文本步骤上限必须在 0.01 到 100 积分范围内。")
    if step["status"] == "done":
        old = prior.get(sid, {})
        check(old.get("state") == "done" and all(old.get(k) == step[k] for k in fields - {"status","locked"}),
              "只有已核对的结果可以跨版本保留。")
        return {**old, "locked": step["locked"]}
    check(step["status"] in ("ready", "paused", "running", "failed", "unknown") and step["outputs"] == [])
    return {k: step[k] for k in fields - {"status"}} | {"state": "ready", "reserved": 0, "sent": False}


def validate_plan(plan, tid, current):
    check(isinstance(plan, dict) and set(plan) == {"id", "version", "policy", "assets", "steps", "status"})
    check(uid(plan["id"]) == tid and 1 <= integer(plan["version"], 1000000))
    policy = plan["policy"]
    check(isinstance(policy, dict) and set(policy) == POLICIES | {"budget"})
    check(all(type(policy[k]) is bool for k in POLICIES))
    check(integer(policy["budget"]) >= current.get("spent", 0), "授权额度低于已结算积分。")
    files = references(plan["assets"])
    seen, requests = set(), set()
    check(isinstance(plan["steps"], list) and 0 < len(plan["steps"]) <= 36)
    prior = {s["id"]: s for s in current.get("steps", [])}
    steps = [validate_step(s, policy, files, prior, seen, requests) for s in plan["steps"]]
    for item in steps:
        if paid(item):
            check(sum(a["size"] for a in plan["assets"] if a["id"] in item["refs"]) <= 30*1024*1024,
                  "模型输入过大，请先在本机压缩。")
    return {"id": tid, "version": plan["version"], "policy": policy, "assets": plan["assets"],
            "steps": steps, "status": "running", "spent": current.get("spent", 0),
            "ledger": current.get("ledger", []), "created": current.get("created", time.time_ns() // 1000000)}


def available(task):
    return task["policy"]["budget"] - task["spent"] - sum(s.get("reserved", 0) for s in task["steps"])


def step_of(task, sid, rid):
    step = next((s for s in task["steps"] if s["id"] == sid and s["rid"] == rid), None)
    check(step, "找不到此任务下的原请求号。", "AGENT_SCOPE", 403)
    return step


def paid(step):
    return step["source"] in ("platform", "own_key")


def settle(task, step, receipt):
    if step.get("receipt"):
        return
    check(step["sent"] and receipt and receipt["rid"] == step["rid"] and
          receipt["status"] in ("completed", "failed"), "服务端尚未确认结算，请查原单。", "AGENT_PENDING", 409)
    charge = integer(receipt["units"])
    check(charge <= step["limit"], "实际账单与本次授权不一致，已停止后续步骤。", "AGENT_SETTLEMENT", 409)
    check(not any(r["rid"] == step["rid"] for r in task["ledger"]), "原单已结算。", "AGENT_RECEIPT", 409)
    check(len(task["ledger"]) < 512, "请新建任务。")
    step["reserved"] = 0
    step["receipt"] = {"rid": step["rid"], "units": charge, "status": receipt["status"]}
    task["spent"] += charge
    task["ledger"].append(step["receipt"])
    step["state"] = "received" if receipt["status"] == "completed" else "failed"


def advance(old, tid, event, *, bill=None):
    """A pure transition. Storage commits only if the read revision still matches."""
    uid(tid)
    check(isinstance(event, dict))
    task = copy.deepcopy(old or {})
    version = integer(event.get("version"))
    action = event.get("action")
    check(isinstance(action, str))
    if action == "authorize":
        check(isinstance(event.get("plan"), dict) and event["plan"].get("version") == version, "任务版本不一致。")
        if task and version == task["version"]:
            # A reopening cannot change the authorized graph, upload permission, service or limits.
            claim = event["plan"]
            bound = ("id", "rid", "tool", "version", "model", "source", "limit", "refs", "deps", "allowUpload", "locked", "binding")
            check(claim.get("id") == tid and task["policy"] == claim.get("policy")
                  and task["assets"] == claim.get("assets") and isinstance(claim.get("steps"), list)
                  and len(claim["steps"]) == len(task["steps"])
                  and all(isinstance(b, dict) and a.get("voiceGrant") == b.get("voiceGrant") and all(a[k] == b.get(k) for k in bound)
                          for a, b in zip(task["steps"], claim["steps"])),
                  "授权内容已变化，请另存新版本。", "AGENT_VERSION", 409)
            if task["status"] != "completed":
                task["status"] = "running"
            return task
        if task:
            check(version > task["version"], "原版本已经过期。", "AGENT_VERSION", 409)
            check(not any(s.get("reserved") or paid(s) and s["sent"] and not s.get("receipt") for s in task["steps"]),
                  "请先核对在途支出。", "AGENT_PENDING", 409)
        result = validate_plan(event["plan"], tid, task)
        previous = {s["rid"] for s in task.get("steps", []) if s["sent"]} | {r["rid"] for r in result["ledger"]}
        check(all(s["state"] == "done" or s["rid"] not in previous for s in result["steps"]),
              "已派发的步骤必须查询原单。", "AGENT_DUPLICATE", 409)
        return result
    check(task, "找不到本账号的任务。", "AGENT_NOT_FOUND", 404)
    check(task["version"] == version, "此版本已过期，请重新打开任务。", "AGENT_VERSION", 409)
    if action == "finish":
        check(event.get("status") in ("paused", "stopped", "failed", "unknown", "completed"))
        if event["status"] == "completed":
            check(all(s["state"] == "done" for s in task["steps"]), "尚有文件未核对。", "AGENT_PENDING", 409)
        if task["status"] != "completed":
            task["status"] = event["status"]
        return task
    step = step_of(task, uid(event.get("id")), uid(event.get("rid")))
    now = time.time_ns() // 1000000
    if action == "begin":
        check(task["status"] == "running" and step["state"] not in ("done", "received") and not step["sent"],
              "已派发或停止，请先核对原单。", "AGENT_DUPLICATE", 409)
        check(all(s["state"] == "done" for s in task["steps"] if s["id"] in step["deps"]),
              "前置步骤还没有完成。", "AGENT_DEPENDENCY", 409)
        check(step["state"] != "running" or not paid(step) or step.get("started", 0) < now-90000,
              "另一窗口正在处理本步骤。", "AGENT_DUPLICATE", 409)
        check(available(task) + step["reserved"] >= step["limit"], "扣除在途金额后授权不足。", "AGENT_BUDGET", 409)
        step.update(state="running", started=now, reserved=step["limit"])
    elif action == "dispatch":
        check(task["status"] == "running" and paid(step) and not step["sent"] and step["state"] == "running"
              and step["reserved"] == step["limit"], "未获授权或已提交，请先查单。", "AGENT_DUPLICATE", 409)
        step.update(sent=True, submitted=now)
    elif action == "query":
        check(paid(step), "此步骤没有服务端原单。")
        if step["state"] != "done" and step.get("receipt", {}).get("status") == "completed":
            step["state"] = "received"
    elif action == "receipt":
        check(paid(step))
        if not step.get("receipt"):
            receipt = bill(step) if bill else None
            if receipt and receipt.get("status") == "approval":
                check(receipt["rid"] == step["rid"] and step["sent"] and step["source"] == "platform"
                      and integer(receipt["units"]) > step["limit"])
                step.update(approval=receipt["units"], state="unknown")
            else:
                settle(task, step, receipt)
    elif action == "approve":
        check(task["status"] != "running" and step["sent"] and not step.get("receipt")
              and step["source"] == "platform" and step.get("approval"), "未发现需要补授权的原单。")
        amount = integer(event.get("units"))
        check(amount == step["approval"] and amount > step["limit"]
              and bill and bill(step) == {"rid": step["rid"], "units": amount, "status": "approval"},
              "实际金额已变更，请先刷新原单。", "AGENT_SETTLEMENT", 409)
        before = task["policy"]["budget"]
        total = max(before, task["spent"] + sum(s["reserved"] for s in task["steps"] if s != step) + amount)
        check(integer(event.get("budget")) == total, "请只核准原单所需的差额。")
        task["policy"]["budget"] = total
        step["authorizedIncrease"] = {"from": step["limit"], "budget": before, "at": now}
        step.update(limit=amount, reserved=amount)
        del step["approval"]
    elif action == "complete":
        outputs = event.get("outputs")
        check(references(outputs, outputs=True), "未收到文件引用。")
        check(all(o["kind"] in CATALOG[step["tool"]]["outputs"] for o in outputs), "产物类型不匹配。")
        if step["state"] == "done":
            check(step["outputs"] == outputs, "旧结果不能覆盖已保存的文件。", "AGENT_VERSION", 409)
            return task
        check(step["state"] in ("running", "received", "unknown") and
              (not paid(step) or step.get("receipt", {}).get("status") == "completed"),
              "请先核对原始账单。", "AGENT_PENDING", 409)
        step.update(state="done", outputs=outputs, ended=now)
    elif action == "rejected":
        # Called only by the host for a definitive pre-submission refusal.
        if step["state"] != "done" and not step.get("receipt"):
            settle(task, step, {"rid": step["rid"], "units": 0, "status": "failed"})
    elif action == "interrupt":
        if step["state"] != "done" and (not step.get("receipt") or step["receipt"]["status"] != "failed"):
            if step.get("receipt", {}).get("status") == "completed":
                step["state"] = "received"
            elif step["sent"] and not step.get("receipt"):
                step["state"] = "unknown"
            else:
                check(event.get("status") in ("paused", "failed", "unknown"))
                step.update(state=event["status"], reserved=0)
    else:
        raise TaskError("未知任务操作。")
    return task
