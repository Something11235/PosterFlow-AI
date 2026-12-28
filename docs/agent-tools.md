# 网页 Agent 创作工具清单

由 `scripts/web-acceptance/catalog.py` 根据运行时登记表和浏览器用例生成。更新清单请运行 `python -B scripts/web-acceptance/catalog.py`。进度与发布状态只看主目录升级手册。

登记 97 项，其中本机已接通 41 项，仅特定设备 8 项，需授权 48 项。这里按可调用操作统计，同一操作的模型、布局和格式选项合并计数。

## 从哪里验证

同一个输入框也支持[直接对话](../scripts/web-acceptance/cases/agent-chat.cjs)。首次默认 GPT-6.3 Astra，登录后可切换模型。[对话功能测试](../scripts/web-acceptance/cases/agent-chat-tools.cjs)覆盖自动压缩、排队与插话、停止续写、持续复核、联网检索、对话附件和文档。与 AI 对话共用服务和计费，聊天记录按账号分开保存在本机。制作附件和预算不会随消息发送。「用作制作要求」只填写输入框，聊天不自动创建任务，不计入制作步骤覆盖率。

打开 [本机 Agent](http://127.0.0.1:4872/?area=agent)，输入目标后点「查看方案」。展开「添加制作步骤」，点开分类或搜索下表中的工具，点击对应工具行的加号。展开新增步骤核对输入、权限、价格与结果。点击用例名可查看具体输入、前置步骤和断言。

- **已接通** 在浏览器内运行，按本次选择的文件处理。选择角色、声音或原作品时仍需有使用权。特定媒体格式取决于当前浏览器，失败保留之前的结果。
- **仅特定设备** 还需浏览器具备相应解码、编码或 WebGL 能力，按实际试编和试跑结果决定。全部网页工具均不要求安装桌面客户端。
- **需授权** 使用登录测试账号与隔离响应复跑。公开网页需明确同意，模型还要核对可用性、平台授权上限或自带 Key 来源。模拟回执可验证请求与结算流程，不能证明真实渠道、模型质量或生产账单。
- **待接入** 用于标识未提供调用链或回读的操作。检查会拒绝未登记的工具、缺少实现或回归映射、未读到实际文件的用例。本清单覆盖已登记的创作操作，不包含管理、充值、改价、取密钥、直接对外发送、替用户确认发布或桌面专属功能。

## 调用与限制

统一入口 [runTool](../frontend/src/lib/agent/tools.js) 接收当前任务、步骤、选中附件及前置产物，返回文件数组。[登记表](../backend/agent_catalog.json) 定义版本和类型，[执行策略](../frontend/src/lib/agent/catalog.js) 定义执行位置、询价、取消、查询、错误处理及限制。[计划](../frontend/src/lib/agent/plan.js) 与[服务端](../backend/agent_tasks.py) 分别校验依赖、授权及额度。

一个任务最多 36 步、24 个附件、合计 128 MB。模型直接附件另限 30 MB，各业务接口还检查具体数量、时长和格式。文件类型为可能的输入和输出，按模式选择，非每次都返回所有类型。工程备份上限 384 MB。`canvasData` 和 `canvasMedia` 是私有工程数据，仅供恢复，公开工作流单独脱敏。

运行 [浏览器回归](../scripts/web-acceptance/README.md) 的 tools 套件后查看 `coverage.json`。每个操作都有任务编号、步骤编号、原请求号、授权上限、实际回执单位、文件 ID、类型、字节数和 SHA-256。1 积分等于 10000 个回执单位。自带 Key 的供应商账单单独核对。

## 资料与文本

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `brief` v1 | 梳理创作资料 | 已接通 | text · image · audio · video · document | brief | [content](../frontend/src/lib/agent/content.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `outline` v1 | 撰写提纲 | 已接通 | brief | text | [content](../frontend/src/lib/agent/content.js) | [detail](../scripts/web-acceptance/cases/detail.cjs) |
| `copy` v1 | 编排文稿与台词 | 已接通 | brief | text | [content](../frontend/src/lib/agent/content.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `extract` v1 | 提取附件资料 | 已接通 | text · document | text | [content](../frontend/src/lib/agent/content.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `web` v1 | 读取公开网页 | 需授权 | url | text | [content](../frontend/src/lib/agent/content.js) | [paid](../scripts/web-acceptance/cases/paid.cjs) |
| `search` v1 | 联网查证与引用 | 需授权 | text | text | [chatService](../frontend/src/lib/agent/chatService.js) | [paid](../scripts/web-acceptance/cases/paid.cjs) |
| `plan` v1 | AI 制作方案 | 需授权 | brief | plan | [chatService](../frontend/src/lib/agent/chatService.js) | [paid](../scripts/web-acceptance/cases/paid.cjs) |
| `write` v1 | AI 文稿与资料整理 | 需授权 | brief | text | [chatService](../frontend/src/lib/agent/chatService.js) | [paid](../scripts/web-acceptance/cases/paid.cjs) |
| `describe` v1 | 反推图片提示词 | 需授权 | image | text | [chatService](../frontend/src/lib/agent/chatService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `split` v1 | AI 剧本拆镜 | 需授权 | text | shots | [chatService](../frontend/src/lib/agent/chatService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `canvasPrompt` v1 | 画布提示词助写 | 需授权 | brief · text | text | [writingService](../frontend/src/lib/agent/writingService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `canvasStory` v1 | 画布智能拆镜 | 需授权 | brief · text | shots | [writingService](../frontend/src/lib/agent/writingService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `canvasAnalysis` v1 | 画布图片反推 | 需授权 | image | text | [writingService](../frontend/src/lib/agent/writingService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |

## 演示文稿与文件

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `pptCoach` v1 | PPT 文稿建议 | 需授权 | brief · text | text | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `pptOutline` v1 | PPT 智能大纲 | 需授权 | brief · text | outline · text | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `pptCompose` v1 | PPT 智能制作 | 需授权 | brief · text | pptx · deck | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `pptPage` v1 | 按大纲制作单页 | 需授权 | outline · text | pptx · deck | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `pptEdit` v1 | PPT 选区编辑 | 需授权 | deck | pptx · deck | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `pptRevise` v1 | PPT 原稿改字 | 需授权 | document · pptx | pptx | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `pptMotion` v1 | PPT 单页动效 | 需授权 | deck · document · pptx | pptx | [pptService](../frontend/src/lib/agent/pptService.js) | [writing](../scripts/web-acceptance/cases/writing.cjs) |
| `slides` v1 | 制作可编辑演示稿 | 已接通 | brief · document · image | pptx · deck | [office](../frontend/src/lib/agent/office.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `document` v1 | 生成可编辑文档 | 已接通 | brief · document | docx | [office](../frontend/src/lib/agent/office.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `table` v1 | 整理报价与表格 | 已接通 | brief · document | xlsx | [office](../frontend/src/lib/agent/office.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `chart` v1 | 数据图表 | 已接通 | data · brief | image | [visuals](../frontend/src/lib/agent/visuals.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `pdf` v1 | 制作 PDF | 已接通 | brief · image · document | pdf | [office](../frontend/src/lib/agent/office.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `revise` v1 | 修改已有 Office 文件 | 已接通 | document | download | [office](../frontend/src/lib/agent/office.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |

## 图像与无限画布

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `poster` v1 | 设计海报 | 已接通 | brief · image | image · layout | [visuals](../frontend/src/lib/agent/visuals.js) | [agent-proposal](../scripts/web-acceptance/cases/agent-proposal.cjs) |
| `generate` v1 | 文生图 | 需授权 | text | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `reference` v1 | 参考图编辑 | 需授权 | text · image | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `inpaint` v1 | 选区重绘 | 需授权 | text · image · mask | image · report | [mediaService](../frontend/src/lib/agent/mediaService.js) | [picture-modes](../scripts/web-acceptance/cases/picture-modes.cjs) |
| `compare` v1 | 多模型生图对比 | 需授权 | text · image | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `pickImage` v1 | 选定图片或尾帧版本 | 已接通 | image · frame | image · report | [local](../frontend/src/lib/agent/local.js) | [detail](../scripts/web-acceptance/cases/detail.cjs) |
| `mjVariation` v1 | Midjourney 生成变体 | 需授权 | image | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [picture-modes](../scripts/web-acceptance/cases/picture-modes.cjs) |
| `mjReroll` v1 | Midjourney 整组重抽 | 需授权 | image | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [picture-modes](../scripts/web-acceptance/cases/picture-modes.cjs) |
| `mjUpscale` v1 | Midjourney 细节放大 | 需授权 | image | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [picture-modes](../scripts/web-acceptance/cases/picture-modes.cjs) |
| `mjCreative` v1 | Midjourney 创意放大 | 需授权 | image | image | [mediaService](../frontend/src/lib/agent/mediaService.js) | [picture-modes](../scripts/web-acceptance/cases/picture-modes.cjs) |
| `slice` v1 | 网格切图 | 已接通 | image | image | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `crop` v1 | 裁切与格式转换 | 已接通 | image | image | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `join` v1 | 拼接图片 | 已接通 | image | image | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `watermark` v1 | 添加水印 | 已接通 | image · text | image | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |

## 视频与分镜

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `movie` v1 | 文生视频 | 需授权 | text | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `animate` v1 | 图生视频 | 需授权 | text · image | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `ends` v1 | 首尾帧生成 | 需授权 | text · image | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `videoReference` v1 | 参考素材创作 | 需授权 | text · image · video · audio · document | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [video-modes](../scripts/web-acceptance/cases/video-modes.cjs) |
| `videoEdit` v1 | 模型编辑视频 | 需授权 | text · image · video · audio | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [video-modes](../scripts/web-acceptance/cases/video-modes.cjs) |
| `extend` v1 | 模型续写视频 | 需授权 | text · image · video · audio | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [video-modes](../scripts/web-acceptance/cases/video-modes.cjs) |
| `draft` v1 | 视频样片 | 需授权 | text · image · video · audio | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [video-modes](../scripts/web-acceptance/cases/video-modes.cjs) |
| `finalVideo` v1 | 从样片生成正式片 | 需授权 | video | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [video-modes](../scripts/web-acceptance/cases/video-modes.cjs) |
| `continueVideo` v1 | 续写已完成的 Omni 视频 | 需授权 | video | video · frame | [mediaService](../frontend/src/lib/agent/mediaService.js) | [video-modes](../scripts/web-acceptance/cases/video-modes.cjs) |
| `story` v1 | 导演方案与分镜 | 已接通 | brief · image · audio | motion · image | [director](../frontend/src/lib/agent/director.js) | [agent-video](../scripts/web-acceptance/cases/agent-video.cjs) |
| `shot` v1 | 逐镜修改与锁定 | 已接通 | motion | motion · image | [director](../frontend/src/lib/agent/director.js) | [remaining](../scripts/web-acceptance/cases/remaining.cjs) |
| `spatial` v1 | 立体镜头 | 仅特定设备 | motion | motion · image | [director](../frontend/src/lib/agent/director.js) | [remaining](../scripts/web-acceptance/cases/remaining.cjs) |
| `render` v1 | 分镜渲染与导出 | 仅特定设备 | motion | video · project · report | [director](../frontend/src/lib/agent/director.js) | [agent-video](../scripts/web-acceptance/cases/agent-video.cjs) |
| `cover` v1 | 设计视频封面 | 已接通 | motion | image | [director](../frontend/src/lib/agent/director.js) | [agent-video](../scripts/web-acceptance/cases/agent-video.cjs) |
| `captions` v1 | 导出字幕 | 已接通 | motion | srt | [director](../frontend/src/lib/agent/director.js) | [agent-video](../scripts/web-acceptance/cases/agent-video.cjs) |

## 音乐与声音

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `score` v1 | 程序配乐 | 已接通 | brief | audio | [local](../frontend/src/lib/agent/local.js) | [remaining](../scripts/web-acceptance/cases/remaining.cjs) |
| `song` v1 | 模型创作音乐 | 需授权 | text | audio | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `inspo` v1 | 参考音频创作 | 需授权 | audio · text | audio | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `adapt` v1 | 改编授权音频 | 需授权 | audio · text | audio | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `speech` v1 | 指定音色朗读 | 需授权 | text | audio | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `voice` v1 | 文字配音 | 需授权 | text | audio | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `personalVoice` v1 | 已授权个人音色配音 | 需授权 | text | audio · srt | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `photoSound` v1 | 按图片配声 | 需授权 | image | audio · srt | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `soundReference` v1 | 按授权录音生成声音 | 需授权 | audio | audio · srt | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `sound` v1 | 视频配声 | 需授权 | video | audio · video · srt | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `dub` v1 | 视频翻配 | 需授权 | video · text · srt | audio · video · srt | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `separate` v1 | 分离音轨 | 需授权 | audio | audio | [soundService](../frontend/src/lib/agent/soundService.js) | [paid-media](../scripts/web-acceptance/cases/paid-media.cjs) |
| `beats` v1 | 分析节奏与强拍 | 已接通 | audio | data | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `foley` v1 | 生成拟音 | 已接通 | brief | audio | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `mix` v1 | 多轨混音 | 已接通 | audio | audio | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |

## 画布与本机工具

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `canvas` v1 | 搭建创作画布 | 已接通 | brief · image · shots | canvas · shots · canvasData · canvasMedia | [board](../frontend/src/lib/agent/board.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `edit` v1 | 合并片段、字幕与转场 | 仅特定设备 | motion · video · srt | canvas · video · srt · canvasData · canvasMedia | [hybrid](../frontend/src/lib/agent/hybrid.js) | [agent-edit](../scripts/web-acceptance/cases/agent-edit.cjs) |
| `timeline` v1 | 剪辑原片与调整音轨 | 仅特定设备 | video · audio · srt | canvas · video · srt · canvasData · canvasMedia | [timeline](../frontend/src/lib/agent/timeline.js) | [detail](../scripts/web-acceptance/cases/detail.cjs) |
| `inspect` v1 | 检查时间线与成片 | 已接通 | motion | report · video | [director](../frontend/src/lib/agent/director.js) | [agent-video](../scripts/web-acceptance/cases/agent-video.cjs) |
| `probe` v1 | 读取文件参数 | 已接通 | file | data | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `still` v1 | 视频截帧 | 已接通 | video | image | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `wav` v1 | 提取音轨与转换 | 仅特定设备 | video · audio | audio | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `rename` v1 | 文件批量命名 | 已接通 | file | download | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |

## 交互作品

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `scene` v1 | 可旋转的 3D 展品 | 仅特定设备 | image · brief | html · project · report | [interactive](../frontend/src/lib/agent/interactive.js) | [agent-play](../scripts/web-acceptance/cases/agent-play.cjs) |
| `game` v1 | 可玩的小游戏 | 已接通 | image · brief | html · project · report | [interactive](../frontend/src/lib/agent/interactive.js) | [agent-play](../scripts/web-acceptance/cases/agent-play.cjs) |
| `interaction` v1 | 交互展示页 | 已接通 | brief · image | html · project · report | [interactive](../frontend/src/lib/agent/interactive.js) | [agent-play](../scripts/web-acceptance/cases/agent-play.cjs) |
| `openStudio` v1 | 从交互工程继续制作 | 已接通 | project | html · project · report · frame | [interactive](../frontend/src/lib/agent/interactive.js) | [studio](../scripts/web-acceptance/cases/studio.cjs) |
| `sceneAI` v1 | 3D 智能创作与改稿 | 需授权 | brief · image · project | html · project · report · frame | [studioService](../frontend/src/lib/agent/studioService.js) | [studio](../scripts/web-acceptance/cases/studio.cjs) |
| `gameAI` v1 | 游戏智能创作与改稿 | 需授权 | brief · image · project | html · project · report | [studioService](../frontend/src/lib/agent/studioService.js) | [studio](../scripts/web-acceptance/cases/studio.cjs) |
| `pageAI` v1 | 交互页面智能创作与改稿 | 需授权 | brief · image · project | html · project · report | [studioService](../frontend/src/lib/agent/studioService.js) | [studio](../scripts/web-acceptance/cases/studio.cjs) |
| `repair` v1 | 检查并修复交互作品 | 已接通 | project | html · project · report · frame | [interactive](../frontend/src/lib/agent/interactive.js) | [remaining](../scripts/web-acceptance/cases/remaining.cjs) |
| `glb` v1 | 导出 3D 模型 | 仅特定设备 | project | glb | [studioExports](../frontend/src/lib/agent/studioExports.js) | [exports](../scripts/web-acceptance/cases/exports.cjs) |
| `captureStudio` v1 | 导出交互画面 | 仅特定设备 | project | image | [studioExports](../frontend/src/lib/agent/studioExports.js) | [exports](../scripts/web-acceptance/cases/exports.cjs) |
| `gameSource` v1 | 导出网页游戏源码 | 已接通 | project | zip | [studioExports](../frontend/src/lib/agent/studioExports.js) | [exports](../scripts/web-acceptance/cases/exports.cjs) |
| `godot` v1 | 导出 Godot 工程 | 已接通 | project | zip | [studioExports](../frontend/src/lib/agent/studioExports.js) | [exports](../scripts/web-acceptance/cases/exports.cjs) |

## 酒馆与剧情

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `role` v1 | 按选中角色助写剧情 | 已接通 | character · brief | text | [content](../frontend/src/lib/agent/content.js) | [transfers](../scripts/web-acceptance/cases/transfers.cjs) |
| `dialogue` v1 | AI 角色对话与场景 | 需授权 | character · text | text | [chatService](../frontend/src/lib/agent/chatService.js) | [transfers](../scripts/web-acceptance/cases/transfers.cjs) |

## 作品与复用

| 调用 ID | 操作 | 条件 | 输入 | 输出 | 代码 | 用例 |
| --- | --- | --- | --- | --- | --- | --- |
| `library` v1 | 读取指定作品与资产 | 已接通 | file | manifest | [content](../frontend/src/lib/agent/content.js) | [remaining](../scripts/web-acceptance/cases/remaining.cjs) |
| `recipe` v1 | 套用已选配方 | 已接通 | recipe | text | [content](../frontend/src/lib/agent/content.js) | [remaining](../scripts/web-acceptance/cases/remaining.cjs) |
| `workflow` v1 | 准备分享工作流草稿 | 已接通 | canvas | workflow | [board](../frontend/src/lib/agent/board.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
| `publish` v1 | 准备社区发布草稿 | 已接通 | file | text | [content](../frontend/src/lib/agent/content.js) | [publication](../scripts/web-acceptance/cases/publication.cjs) |
| `package` v1 | 整理素材与交付文件 | 已接通 | file | zip | [local](../frontend/src/lib/agent/local.js) | [agent-local](../scripts/web-acceptance/cases/agent-local.cjs) |
