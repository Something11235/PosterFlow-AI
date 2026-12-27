# Claude Opus 5.6 接入与回归

## 选择模型

平台文本列表按 GPT-6.3 Astra、GPT-6.2 Sol、Claude Opus 5.6、DeepSeek 4.1 Flash 排列。AI 对话、代码视频、一键 PPT、AI 酒馆共用文本型号。3D 与游戏自由创作可选 Astra 和 Claude。酒馆默认 DeepSeek，角色回复、自动摘要、代写、角色编辑、场景图与配乐描述的助写读取同一份酒馆设置。切换模型只影响新请求。检索资料与实际生成图片或音乐是独立操作。

画布普通文本在模型超时或不可用时按上述顺序尝试。遇到已暂停的候补模型跳过，不重复扣款。图片分析和画布联网仍限制首选 Astra。不要把附件或图片传到不支持的备用接口。

## 请求契约

- BuyToken 的请求 ID 是 `claude-opus-5-6`。沿用服务端 `PLATFORM_PPT_API_KEY`，不为 Claude 增设前端 Key。共享的 `PLATFORM_PPT_API_ENDPOINT` 使用完整的 `https://api.buytoken.work/v1/chat/completions`。仅在平台选择 Claude 时，由 `backend/anthropic_messages.py` 将路径换成 `/v1/messages`，域名不变。使用 `x-api-key` 和 `anthropic-version: 2023-06-01`。使用者自行填写的 OpenAI 兼容接口保持原协议。酒馆的 DeepSeek 继续使用独立酒馆凭据。
- `system` 从消息中分离，图片用 base64 内容块。适配器解析 JSON 和 SSE，正文只取文本块。思考、签名、加密搜索内容不写入回复。思考使用 adaptive，档位依次为 `low`、`medium`、`high`、`xhigh`、`max`。指定联网时校验实际搜索和来源。拒绝请求、取消、异常中断、到达长度上限分别处理。
- [Claude 官方规格](https://platform.claude.com/docs/en/models/opus-5-6/overview)给出的上下文为 1,000,000 Token，单次最多输出 128,000 Token。输入、思考、工具结果与输出共享窗口。网站用本地 o200k_base 近似估算，计费看实际回执。完整请求体最多 4,300,000 字节，PPT 正文仍有 4,200,000 字节限制。工程大小、附件类型、服务商超时和账户余额分别检查。
- 优先核对 [BuyToken 接入说明](https://api.gimmitk.com/docs/claude-code)、[Anthropic Messages 接口](https://platform.claude.com/docs/en/api/messages/create)及[分组价](https://api.buytoken.work/api/v1/pricing?model=claude-opus-5-6)。中转接受超过官方上限的参数并返回短答，无法证明能实际输出该长度。

## 账务

使用 `cc-ccmax-ultra` 分组，按公开接口的人民币金额乘 15。以下是接入时每百万 Token 的初始费率，后续按[价格同步规则](supplier-pricing.md)和请求的原价格快照执行。

| 类别 | 人民币 | 积分 |
| --- | ---: | ---: |
| 普通输入 | 4 | 60 |
| 缓存读取 | 0.2 | 3 |
| 5 分钟写入 | 5 | 75 |
| 1 小时写入 | 8 | 120 |
| 输出 | 20 | 300 |

Anthropic 原始 `input_tokens` 只含普通输入。平台总输入为普通输入加缓存读取与写入总量。管理员补录需填合计输入，1 小时写入属于写入总量的一部分。5 分钟写入量为总写入减去 1 小时写入。费用各项相加后向上取到 0.0001 积分。实际归一化与校验见 `normalize_usage` 和 `private.tavern_usage`。单次自动切换只结算最终有效模型的实际用量。

## 数据库升级

先确认既有迁移及远端登记记录，再按依赖顺序应用缺失项。托管环境登记时间可能与文件前缀不同，应核对名称和内容。不要重复执行已应用迁移。

1. [系统音色收藏](../supabase/migrations/20261227152344_seed_tts_voice_favorites.sql)
2. [酒馆平台多模型](../supabase/migrations/20261227152857_tavern_chat_models.sql)
3. [其他账号收藏](../supabase/migrations/20261227153305_account_favorites.sql)
4. [Claude 费率、缓存写入与路由](../supabase/migrations/20261227154127_claude_opus_56.sql)
5. [Claude 上下文与用量校验](../supabase/migrations/20261227155327_claude_opus_56_context.sql)

## 发布核对

1. 核对 `/api/chat/config`、`/api/tavern/config`、`/api/ppt/config`、`/api/canvas-ai/config` 的模型与定价。以模型项的限制为准，顶层默认值供旧客户端兼容。
2. 用无隐私样例检查 JSON、流式首段、停止与恢复、图片、联网引用和各档思考。长输入用首、中、尾三个随机标记核对实际读取能力，并记录供应商输入计数。不得以请求参数代替实际输出测量。
3. 先选 Claude，分别触发酒馆角色回复和字段助写。改选 DeepSeek 后重复，确认上游路径和账单模型一致。模拟上游断连，查询原编号只读已有任务。对有部分回复、用量不确定的任务保留核对路径。
4. 在隔离库运行 [Claude 结算测试](../supabase/tests/claude_opus_56.sql) 与[容量测试](../supabase/tests/claude_opus_56_context.sql)。回滚优先恢复兼容的应用版本，保留新增列、订单、收藏与价格快照。
