# PosterFlow AI 本地运行与部署

项目使用 **React + Vite + Tailwind CSS** 构建界面，**Fabric.js** 提供画布编辑，后端为 **Flask**，账户、数据库与私有存储使用 **Supabase**，线上运行于 **Vercel**。

## 本地运行与检查

需要 Node.js 20.19+（或兼容的更新版本）、Python 3.11+，以及自行配置的开发服务。

在项目根目录运行：

```powershell
# 首次安装依赖
.\start-dev.bat --setup-only

# 按 .env.example 在本地创建 .env，并配置自己的开发服务
# 前端的 VITE_ 公开配置按 Vite 规则放在 frontend/.env.local
# 仅可填写可公开的 Supabase URL 与发布密钥，不能放服务端 Secret

# 启动后端 5001 与前端 3001
.\start-dev.bat

# 完整工作台的本地自带 Key 模式（无需正式账号或数据库）
# 后端 5001，前端 http://127.0.0.1:3002/
.\start-dev.bat --local-own-key
```

账号、积分和持久化生成功能需要配置自己的 Supabase 与上游服务。未配置时不具备真实生成能力。数据库迁移须先核对目标环境和已执行记录，再按依赖准备，避免重复应用。

一键 PPT 使用服务端的 `PLATFORM_PPT_API_KEY`，画布的 AI 拆镜和提示词助写也使用这把 Key。自行部署时，请在 BuyToken 后台为它开通 `gpt-6.3-astra`、`gpt-6.2-sol` 和 `deepseek-v4.1-flash`。酒馆的 GPT 6.3 Astra 也沿用一键 PPT 的 Key 与接口，未配置时沿用酒馆连接。DeepSeek 使用 `PLATFORM_TAVERN_API_KEY`。升级前请在原有迁移基础上应用 [Astra 6.3 迁移](../supabase/migrations/20261212151941_upgrade_astra_63.sql)。

`--local-own-key` 使用同一套完整工作台界面，隔离真实环境文件和 Supabase 配置，供手动填写 BuyToken Key 验收 GPT2.6。任务、参考素材和结果只保存到本机忽略目录 `artifacts/local-own-key/`。不扣网站积分，上游按实际调用计费。参考图、局部编辑和画布可通过实际上游验证，尚未实测的能力不作保证。该开发入口只允许本机访问，不作为正式部署入口。

若 Windows 占用或保留默认后端端口 `5001`，可在启动隔离后端与前端的环境中同时设置 `POSTERFLOW_LOCAL_BACKEND_PORT=5151`，更换本地代理端口。

```powershell
npm --prefix frontend test
npm --prefix frontend run lint
npm --prefix frontend run build
python -m unittest discover -s tests -p "test_*.py"
git diff --check
```

本地 `.env`、会话、私有媒体和部署凭据不提交到仓库。前端 `VITE_*` 会进入浏览器构建，只放可公开的配置。

密码登录和读取认证用户先直连 Supabase，遇到网络错误或 8 秒超时后，自动切换本站 `/api/auth/proxy/*` 备用接口一次。密码错误、邮箱未验证及限流等明确 HTTP 响应不触发切换。注册、找回密码、验证和会话刷新使用单次同源请求，避免双路重发邮件或交换一次性凭证。会话刷新仍遵循 SDK 原有重试机制。原项目的会话存储保持不变，不要求重新注册。

备用接口只转发到固定的 Supabase Auth 服务。服务端读取现有 `SUPABASE_URL` 和公开的 `VITE_SUPABASE_ANON_KEY`（也支持 publishable key）。只允许规定的认证路径，不使用 service-role key，不转发浏览器 Cookie，不缓存认证响应。独立部署前后端时，也须向后端提供该公开 Key。网络异常与邮箱／密码错误分别提示。

备用线路减少了对浏览器直连认证域名的依赖，但域名在国内注册并不改变 Vercel 服务器的位置，也不能保证所有用户到 Vercel 的网络畅通。代理仍受 [Supabase Auth 限流](https://supabase.com/docs/guides/auth/rate-limits) 约束，上游可能按服务器出口 IP 合并计数。保留 429 与重试等待提示，限流不触发自动换线。

## AI 酒馆平台积分配置

正式站已接入酒馆平台积分。自行部署时，仓库的环境变量模板默认关闭平台服务。先核对目标库既有迁移和依赖，再依次应用并验证 [`20261111115503_tavern_billing.sql`](../supabase/migrations/20261111115503_tavern_billing.sql)、[`20261111131934_tavern_continuous_billing.sql`](../supabase/migrations/20261111131934_tavern_continuous_billing.sql)、[`20261111134756_tavern_assist.sql`](../supabase/migrations/20261111134756_tavern_assist.sql) 与 [`20261111160921_tavern_all_time_totals.sql`](../supabase/migrations/20261111160921_tavern_all_time_totals.sql)，随后为 Flask / Vercel Functions 配置下列服务端变量。助写迁移增加调用类型，累计统计迁移仅增加只读管理员汇总，不调整费率。数据库仍使用现有 Supabase 配置。已应用的迁移不能重复执行，也不要仅凭本地与远端时间戳不同就重跑历史 SQL。

| 变量 | 值 |
| --- | --- |
| `PLATFORM_TAVERN_ENABLED` | `true` 开启。默认 `false` |
| `PLATFORM_TAVERN_API_KEY` | 平台专用对话 Key |
| `PLATFORM_TAVERN_API_ENDPOINT` | 默认 `https://api.buytoken.work/v1/chat/completions` |
| `PLATFORM_TAVERN_MODEL` | 当前支持 `deepseek-v4.1-flash` |

这些变量不能使用 `VITE_` 前缀，不覆盖现有图片、音乐或视频配置。自带 Key 模式无需上述变量，也不扣平台积分。平台开关、密钥或账务迁移尚未就绪时，网站不会开放平台对话。

在 Vercel 项目「Settings → Environment Variables」中按环境配置，API Key 设为敏感变量。Production 与 Preview 分别管理，保存后重新构建、部署对应版本才会生效。本地隔离构建产物不能用于正式发布。

平台每次先根据请求大小和最大回复长度估算预留积分。这不是实际 Token 用量或最终费用。返回可信输入、输出用量后自动扣分。未返回缓存明细按普通输入价，确认缓存命中才享优惠。每百万 Token，酒馆 DeepSeek 未缓存输入 6、输出 24、缓存读取 0.12 积分。GPT 6.3 Astra 普通输入 24、输出 120、缓存读取 1.2、缓存写入 30 积分，输入超过 272,000 时整轮分别为 48、180、2.4、60。自动切换时仅按最终有效回复模型结算，合计后向上取四位小数，退还预留差额。缓存属于输入，推理属于输出，不重复收费。自动剧情摘要与普通聊天分别计费。

确定未提交或被拒绝的请求退款。只有超时、输入输出缺失或实际费用超过预留才保留异常账单，不自动重发、不额外补扣。不会仅因缓存字段缺失挂起，也不以一条异常账单阻断其他对话。用户可在酒馆的「平台账单」查询，管理员可核对供应商记录后填写原因结算或退款。仍在处理的请求暂不允许人工退款。管理员只能按已核实且不超过预留的费用结算，不能通过该功能追加扣款。

服务端保存请求编号、用量和账单，不保存用户自带 Key。部署新版 API 前须应用 [`20261116161207_tavern_input_retention_72h.sql`](../supabase/migrations/20261116161207_tavern_input_retention_72h.sql)：新增 `input_text` 保存请求最后一条 `user` 消息，`input_expires_at` 固定为该请求创建后 72 小时。聊天保存本轮发言，摘要和助写保存各自的本轮输入。重复请求不覆盖正文、不延长到期时间，旧请求不补写。AI 回复仍单独按保存时刻保留 72 小时，期限内支持本人查询恢复。

正文清理函数 `private.prune_tavern_responses()` 会同时清理到期的输入和回复，包括没有收到回复的请求。已有 `pg_cron` 每小时执行，未安装该扩展的环境须另行调度。回复到期即停止通过 API 返回，定时任务随后清空正文。输入不通过用户或管理员账单接口返回，只可由有数据库权限的管理者查看。清理不删除财务记录、不影响浏览器聊天存档。已清理的历史正文无法恢复，以前未保存的用户输入也无法从数据库补回。关闭 `PLATFORM_TAVERN_ENABLED` 可停止新的平台调用，旧账查询与核对仍可用。

## 音频服务

平台音频默认使用服务端的 `APIMART_MUSIC_API_KEY`。需要单独配置时，可设置 `APIMART_AUDIO_API_KEY` 覆盖。所用 Key 须开通 `seed-audio-1.5`。应用仓库中的音频任务和临时素材清理迁移后即可使用平台积分模式。后台对账入口为 `POST /api/seed-audio/reconcile`，调度端以 `SEED_AUDIO_RECONCILE_SECRET` 作 Bearer 凭证。
