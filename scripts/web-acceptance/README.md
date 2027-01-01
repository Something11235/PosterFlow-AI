# 网页端隔离验收

用本仓库的 Python 环境和前端依赖，另准备可用的 Playwright Node 包和浏览器。Windows 默认使用 Edge，其他系统默认使用 Playwright 的 Chromium。完整套件用测试机上的 `ffmpeg` 制造彩条、噪声和原片输入，用 `ffprobe` 和 `ffmpeg` 独立解码检查下载结果。实际网站通过浏览器处理、预览和导出。

从代码工作树根目录执行下列命令。若 `playwright` 已能由 Node 解析，可省略 `--playwright`。可用 `--channel chrome` 指定其他已安装的兼容浏览器。

```powershell
python -B -X utf8 scripts/web-acceptance/run.py --playwright "本机安装的 node_modules/playwright 路径"
```

- `--preview` 只构建并启动本机体验，默认 [Agent](http://127.0.0.1:4872/?area=agent) 和 [本地社区身份](http://127.0.0.1:4872/_preview/community-accounts)。无需 Playwright 或 FFmpeg。用 `--port` 改端口，Ctrl+C 退出。专用目录 `artifacts/web-preview` 保留本地社区数据。仅将可公开的演示文件放进该目录的 `samples` 子目录，若有 `samples/try/index.html` 会输出样例地址。不会启动模拟登录和账单服务。
- `--suite webkit` 使用指定 Playwright 包的 WebKit。先安装该版本配套的 WebKit 浏览器，多版本测试时可分别设置 `PLAYWRIGHT_BROWSERS_PATH` 和 `--playwright`。仅构建隔离站，检查首次发送、中文输入法选字、回车换行、流式回复、附件、停止、分词失效与长文保护、Agent 及手机和平板布局。更改分词、请求取消或对话框时，至少复测 WebKit 16.4、17.0 和当前稳定版。WebKit 结果不代表苹果真机验证。
- `--suite guides` 检查首页入口和引导。包含首次可见、声明与公告两种先后顺序、延迟加载、两名模拟用户、跳过和重看、键盘、刷新、320 / 390 / 1440 宽度及广场撤回。首次访问默认极光。侧栏或手机顶栏的「切换主题」菜单可选深色、浅色和极光，测试覆盖键盘操作、跨页保留、刷新和深色下 Agent 与 AI 对话的背景一致性。Agent 新手指引分别框选回形针和「添加制作附件」。有对话材料时另讲如何复制图片或已读文字，核对原图提示、附件隔离和不自动发送。另核对小助手与同级导航样式一致，创作画布的三框同步轻抬和单次扫光、波形固定、圆点与标签间距、键盘与减少动态效果，以及整页极光在侧栏伸缩期间的连续性、各模块的蓝紫顶栏、原版切换、图像灵感示例的追加与撤销、两种画布在三套配色下的网点，以及老画布恢复后导出 PNG 无网点。
- 同组的 `tutorials.cjs` 从 Agent、画布四个视图和代码视频进入实操演示。检查打开前无教程资源请求、10 段录屏的 90 个操作步骤、分步暂停、重播、倍速、全屏、失败时可读文字并重试、关闭回焦和保留草稿。视频和时间点在 `frontend/src/components/tutorials/`，替换录屏时同步更新 `lessons.json` 和用例。
- `--suite workspace` 检查分镜图画幅默认跟随提示词、固定比例和视频设置相互独立、极光导航与原版切换、空白分镜起稿和示例。覆盖 1 至 32 镜的数量边界、逐镜配图与时长、增删复制和撤销。原片切点测试核对 150 帧的原始时间、进度和节拍，再测试重排、变速和原件不变。再从六镜预览走到成片，覆盖资产隔离、配方、本地工具、最近创作、社区、时间线、助手、单镜超时查单及 17 的旧工程与横竖 60 帧导出。
- `--suite tools` 检查[运行时清单](../../docs/agent-tools.md)中的操作、权限、恢复和实际文件。含右上角对话服务切换、同框对话、默认模型和切换、登录取回问题、查回与停止、选用回答、保护制作附件与草稿。`agent-chat-tools.cjs` 在桌面与窄屏操作排队、插话、停止续写、压缩、书签、联网、对话附件、下载预览和持续复核。模拟文本服务，检查真实的请求体和本机记录，回复正文隐藏模型与积分。含本机视频编码，需足够的浏览器存储、内存及 WebGL 支持。
- `--suite agent-canvas` 检查 Agent 搭建画布和两种执行权限。`agent-access` 核对海岸预设、单独积分上限、AI 决定与手动设置、连续回车、复用分镜回执、成片与可编辑画布。模拟账号在本机完成「按回复搭画布」、带制作附件起稿、报价与确认、依赖顺序、暂停和续做、尾帧接续、上传期间跨页修改后的拦截。核对确认前无生成和上传，刷新不重发。用新手引导套件另验画布清单引导。追加 `--desktop-draft "练习文件.pfcanvas"` 可用 `scripts/client-acceptance/agent-canvas.cjs` 打印的 `QA draft` 路径，验证桌面端导出的三镜练习草稿能在独立网页账号导入。只使用测试数据。
- 默认 `all` 顺序执行各组。测试机在有图形能力的环境下运行。脚本不会安装依赖，也不把缺少编码器或模型配置算作成功。

构建后逐字节核对 DeepSeek 分词模块与后端数据。禁止出站请求独立的 `.bin` 文件，以免系统下载管理器接管站内资源。`agent-feature.cjs` 在 18 个宽度、两种主题下检查首页图文和减弱动效设置。`home-studio.cjs` 另测平板导航与还原背景。

测试构建、浏览器截图、文件、每组日志和测试数据保存在本次输出的 `artifacts/acceptance-*` 目录。两个临时服务只监听随机的 `127.0.0.1` 端口，使用本地 SQLite 和内存账单。测试进程直接读本次构建产出的静态 JS、CSS、图片与字体，页面主请求和业务接口仍访问本机服务。服务端限制非本机连接，浏览器将登录、供应商及媒体响应限定在测试样例。结束时关闭服务，仅保留证据。请勿将模拟服务用作正式后端。

`sync.json` 比对固定与变速的测试声、画面响应帧和实际解码出的波峰。`decoded.json` 记录下载的 MP4 规格与音轨解码摘要，第三镜修订前后两种画幅的音轨应一致。`proof.jsonl` 逐次记录浏览器从本次账号的 IndexedDB 重新取得并核对摘要的文件。`coverage.json` 在操作、输出和指定用例都匹配后生成。用例中模拟的供应商回执仅证明适配、预算、恢复和去重逻辑。数据库函数另用 `node scripts/sql-regression/check.mjs` 验证。实际手机、线上账单与正式模型表现仍要单独验收。

新增功能时，先更新对应站内引导，核对 `frontend/src/lib/agent/creativeSkills.js` 的检索词及 `siteGuide.js` 的实际能力。运行 `node --test tests/agentKnowledge.test.mjs`（在 `frontend` 目录）验证所有引导都能查到、工具授权与费用提示一致。无需复制整本手册。新增工具时，维护 `backend/agent_catalog.json`、执行器、权限和费用规则，在 `cases` 补真实调用与文件回读，更新 `catalog.py` 的调用映射与用例。运行 `python -B scripts/web-acceptance/catalog.py` 生成文档，再跑 `python -B -m unittest tests.test_agent_inventory` 和 tools 套件。
