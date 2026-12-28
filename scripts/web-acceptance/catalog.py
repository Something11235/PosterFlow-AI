"""Build the tool inventory from the shared runtime declarations and browser cases."""
from collections import Counter
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CATALOG = json.loads((ROOT / "backend/agent_catalog.json").read_text(encoding="utf-8"))
DOCUMENT = ROOT / "docs/agent-tools.md"

# A case must deliver each declared operation and read its actual bytes from IndexedDB.
CASES = {
    "paid": "web search plan write",
    "agent-proposal": "brief extract copy poster slides table chart pdf document revise",
    "detail": "outline pickImage timeline",
    "agent-local": "slice crop join watermark beats foley mix canvas probe still rename wav workflow package",
    "paid-media": ("generate reference compare describe split animate ends movie song adapt inspo voice speech "
                   "personalVoice photoSound soundReference sound dub separate"),
    "writing": ("canvasPrompt canvasAnalysis canvasStory pptCoach pptOutline pptPage pptCompose pptEdit "
                "pptRevise pptMotion"),
    "picture-modes": "inpaint mjVariation mjReroll mjUpscale mjCreative",
    "video-modes": "videoReference videoEdit extend draft finalVideo continueVideo",
    "agent-video": "story inspect render cover captions",
    "agent-edit": "edit",
    "remaining": "recipe library score shot spatial repair",
    "agent-play": "game scene interaction",
    "studio": "openStudio sceneAI gameAI pageAI",
    "exports": "glb gameSource godot captureStudio",
    "transfers": "role dialogue",
    "publication": "publish",
}
ADAPTERS = {
    "content": "brief outline copy extract web role library recipe publish",
    "chatService": "search plan write describe split dialogue",
    "writingService": "canvasPrompt canvasStory canvasAnalysis",
    "pptService": "pptCoach pptOutline pptCompose pptPage pptEdit pptRevise pptMotion",
    "visuals": "poster chart",
    "mediaService": ("generate reference inpaint compare mjVariation mjReroll mjUpscale mjCreative "
                     "movie animate ends videoReference videoEdit extend draft finalVideo continueVideo"),
    "local": "pickImage slice crop join watermark score beats foley mix probe still wav rename package",
    "director": "story shot spatial render cover captions inspect",
    "soundService": "song inspo adapt speech voice personalVoice photoSound soundReference sound dub separate",
    "board": "canvas workflow",
    "hybrid": "edit",
    "timeline": "timeline",
    "office": "slides document table pdf revise",
    "interactive": "scene game interaction openStudio repair",
    "studioService": "sceneAI gameAI pageAI",
    "studioExports": "glb gameSource godot captureStudio",
}


def invert(groups):
    result = {}
    for name, keys in groups.items():
        for key in keys.split():
            if key in result:
                raise ValueError(f"Duplicate tool {key}")
            result[key] = name
    if set(result) != set(CATALOG):
        raise ValueError(f"Missing or obsolete tools {sorted(set(result) ^ set(CATALOG))}")
    return result


def status(tool):
    return {"local": "已接通", "device": "仅特定设备"}.get(tool["runner"], "需授权")


def inventory():
    cases, adapters = invert(CASES), invert(ADAPTERS)
    counts = Counter(status(t) for t in CATALOG.values())
    rows = [
        "# 网页 Agent 创作工具清单", "",
        "由 `scripts/web-acceptance/catalog.py` 根据运行时登记表和浏览器用例生成。更新清单请运行 "
        "`python -B scripts/web-acceptance/catalog.py`。进度与发布状态只看主目录升级手册。", "",
        f"登记 {len(CATALOG)} 项，其中本机已接通 {counts['已接通']} 项，"
        f"仅特定设备 {counts['仅特定设备']} 项，需授权 {counts['需授权']} 项。"
        "这里按可调用操作统计，同一操作的模型、布局和格式选项合并计数。", "",
        "## 从哪里验证", "",
        "同一个输入框也支持[直接对话](../scripts/web-acceptance/cases/agent-chat.cjs)。首次默认 GPT-6.3 Astra，登录后可切换模型。"
        "[对话功能测试](../scripts/web-acceptance/cases/agent-chat-tools.cjs)覆盖自动压缩、排队与插话、停止续写、持续复核、联网检索、对话附件和文档。"
        "与 AI 对话共用服务和计费，聊天记录按账号分开保存在本机。制作附件和预算不会随消息发送。"
        "「用作制作要求」只填写输入框，聊天不自动创建任务，不计入制作步骤覆盖率。", "",
        "打开 [本机 Agent](http://127.0.0.1:4872/?area=agent)，输入目标后点「查看方案」。"
        "展开「添加制作步骤」，点开分类或搜索下表中的工具，点击对应工具行的加号。展开新增步骤核对输入、权限、价格与结果。"
        "点击用例名可查看具体输入、前置步骤和断言。", "",
        "- **已接通** 在浏览器内运行，按本次选择的文件处理。选择角色、声音或原作品时仍需有使用权。"
        "特定媒体格式取决于当前浏览器，失败保留之前的结果。",
        "- **仅特定设备** 还需浏览器具备相应解码、编码或 WebGL 能力，按实际试编和试跑结果决定。"
        "全部网页工具均不要求安装桌面客户端。",
        "- **需授权** 使用登录测试账号与隔离响应复跑。公开网页需明确同意，模型还要核对可用性、平台授权上限或自带 Key 来源。"
        "模拟回执可验证请求与结算流程，不能证明真实渠道、模型质量或生产账单。",
        "- **待接入** 用于标识未提供调用链或回读的操作。检查会拒绝未登记的工具、缺少实现或回归映射、未读到实际文件的用例。"
        "本清单覆盖已登记的创作操作，不包含管理、充值、改价、取密钥、直接对外发送、替用户确认发布或桌面专属功能。",
        "", "## 调用与限制", "",
        "统一入口 [runTool](../frontend/src/lib/agent/tools.js) 接收当前任务、步骤、选中附件及前置产物，返回文件数组。"
        "[登记表](../backend/agent_catalog.json) 定义版本和类型，[执行策略](../frontend/src/lib/agent/catalog.js) "
        "定义执行位置、询价、取消、查询、错误处理及限制。[计划](../frontend/src/lib/agent/plan.js) 与"
        "[服务端](../backend/agent_tasks.py) 分别校验依赖、授权及额度。", "",
        "一个任务最多 36 步、24 个附件、合计 128 MB。模型直接附件另限 30 MB，各业务接口还检查具体数量、时长和格式。"
        "文件类型为可能的输入和输出，按模式选择，非每次都返回所有类型。工程备份上限 384 MB。"
        "`canvasData` 和 `canvasMedia` 是私有工程数据，仅供恢复，公开工作流单独脱敏。", "",
        "运行 [浏览器回归](../scripts/web-acceptance/README.md) 的 tools 套件后查看 `coverage.json`。"
        "每个操作都有任务编号、步骤编号、原请求号、授权上限、实际回执单位、文件 ID、类型、字节数和 SHA-256。"
        "1 积分等于 10000 个回执单位。自带 Key 的供应商账单单独核对。", "",
    ]
    for group in dict.fromkeys(tool["group"] for tool in CATALOG.values()):
        rows.extend([f"## {group}", "", "| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |",
                     "| --- | --- | --- | --- | --- | --- | --- |"])
        for key, tool in CATALOG.items():
            if tool["group"] != group:
                continue
            handler, case = adapters[key], cases[key]
            rows.append(f"| `{key}` v{tool['version']} | {tool['name']} | {status(tool)} | "
                        f"{' · '.join(tool['inputs'])} | {' · '.join(tool['outputs'])} | "
                        f"[{handler}](../frontend/src/lib/agent/{handler}.js) | "
                        f"[{case}](../scripts/web-acceptance/cases/{case}.cjs) |")
        rows.append("")
    return "\n".join(rows)


if __name__ == "__main__":
    DOCUMENT.write_bytes(inventory().encode("utf-8"))
