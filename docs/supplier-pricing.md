# 供应商报价与结算

## 生效范围

新增视频型号、清晰度或计费版本先查[视频模型上架与积分预留](video-reservation.md)。新建任务按[型号与计费版本](../backend/video_reserve_tiers.json)分档，实际结算仍走原价卡和费用快照。

- 视频创作和创作画布的 16 款视频模型共用 [APIMart 付费档报价](https://api.apimart.ai/api/pricing/model?model=seedance-2.0-mini)。每款模型独立记录上次查价时间，画布和视频工作区共用前端缓存。最终扣款依据[任务查询](https://docs.apimart.ai/cn/api-reference/tasks/status)返回的实际费用和建单时的换算规则。账户专属优惠可能使实际费用与预估不同。
- [Seedance 2.6](https://apimart.ai/zh/model/seedance-2-6) 使用 `seedance-2-6`。按 720P、1080P、4K 区分有无参考视频，共六档。使用参考视频时按含视频单价计算输出与输入视频总时长，自动时长按 30 秒预估输出。实际费用按建单快照结算。详见 [2.6 接入与验证](video-seedance26.md)。
- [Seedance 2.6 Flash](https://apimart.ai/zh/model/seedance-2-6-flash) 使用 `seedance-2-6-flash`，独立获取 480P、720P、1080P 的普通和含参考视频单价。输出与参考视频计时、实际费用结算规则沿用 2.6。
- [Muse Video 2.0 Ext](https://docs.apimart.ai/cn/api-reference/videos/muse-video-ext/generation) 按 720P 时长预估，按实际费用结算。上线前在 APIMart 后台为正式站 API Key 开通 `muse-video-2-ext`。
- Seedance 2.0 Mini 新任务按美元费用 × 7 × 1.2 ÷ 0.38 换算，向上取到半积分。预留金额用预计费用的 1.6 倍再换算取整。例如 720P 无参考视频生成 10 秒，按每秒 0.0390344 美元估算，预估 9 积分，预留 14 积分。如果最终费用相同，退回 5 积分。费用缺失或矛盾时等待核实。历史固定价任务保留原价。
- 平台 AI 对话、酒馆对话与摘要、提示词助写与反推、画布拆镜和 PPT 文稿及对话共用一张 [BuyToken 公开分组价](https://api.buytoken.work/api/v1/pricing?model=gpt-6.3-astra,gpt-6.2-sol,claude-opus-5-6,deepseek-v4.1-flash)。GPT 使用 `codex-plus号池-稳定`，[Claude Opus 5.6](claude-opus-5-6.md) 使用 `cc-ccmax-ultra`，DeepSeek 使用 `deepseek-promotion`。切换正式 Key 所属分组时，需同步核对分组 ID。
- 文字请求创建时锁定每百万 Token 的分组人民币单价 × 15。结算使用实际 Token 数，普通输入扣除独立计费的缓存读写，Claude 缓存写入按 5 分钟和 1 小时拆分，各项合计后向上取到 0.0001 积分。自动切换模型仅收最终有效结果一次。画布与 PPT 固定使用 DeepSeek 高峰成本，其余按建单时段。北京时间工作日 09:00–12:00、14:00–18:00 为高峰。节假日和调休配置覆盖到 2027 年，后续按年度通知更新 `private.buytoken_peak`。
- 用户自带 Key 不扣站内积分。图像、音乐和音频生成的价格保持原样。

## 自动查价

Supabase 的 `posterflow-supplier-prices` 每 15 分钟在数据库里检查一次。每条报价记录从上次尝试起满 **72 小时** 才能再次查价。新记录优先，已有记录按 `checked_at` 从早到晚排。每轮最多向一家供应商发送一次请求。没有到期记录时不发请求。多条同时到期会依次顺延。

- 当前有 16 款视频模型和一张汇总四款文字模型的报价。正常情况下三天约 17 次外部请求。生图、音乐和音频沿用本地计价规则。文字模型的高峰时段仍按建单时间判断。
- 同步失败也更新 `checked_at`，避免密集重试。`refreshed_at` 表示最近成功时间。失败保留最近一次有效报价，尚无有效报价时走内置价。故障时先查 `last_error`，再决定是否需要单独刷新。
- 后台查价由数据库直接访问公开报价接口。前端读取本站配置、任务轮询、用户生成和结算各自独立。已有价格快照继续有效。
- 新增型号使用空闲的唯一 `slot`，保持视频非负、文字汇总为 -1。调度不再对 15 取余，无需靠固定的编号范围才能被选中。

## 发布与核对

1. 依次应用 20261218 的 `010000_seedance_mini_actual_cost`、`020000_supplier_price_sync`、`030000_video_live_estimates`、`040000_text_price_snapshots`、`050000_muse_video`、`060000_admin_ai_chat_overview` 和 `070000_admin_overview_fast` 七份迁移。按版本顺序应用后续迁移，Seedance 2.6 对应 `20261221081838_seedance26_video.sql`，随后应用 `20261221083529_video_supplier_price_cadence.sql` 更新全部查价频率。Flash 对应 `20261222144846_seedance26_flash_video.sql`，自动加入 72 小时查价队列。已登记的同名迁移先核对内容，避免重复执行。数据库核验后再发布应用。计时任务依赖 pg_cron 和 extensions.http_get，使用公开网址，不发送任何 Key 或用户内容。
2. 检查 `cron.job` 中的 `posterflow-supplier-prices` 应只有一项启用，表达式为 `*/15 * * * *`。用数据库管理权限执行下方只读查询，核对最近检查、成功时间及错误列。新周期不清空原记录，未到期时检查时间保持不变。
3. 核对视频工作区与画布相同参数的预估和预留，检查文本配置和新请求价格快照。服务端展示价格缓存 60 秒。调价前创建的请求继续沿用原快照。报价异常时保留最近一次有效价，首次成功前沿用内置价。

```sql
select model, refreshed_at, checked_at, last_error
from private.supplier_price_cards
order by slot;
```

SQL 验收脚本位于 `supabase/tests/`，前七份脚本与迁移英文部分同名，2.6 和 Flash 分别使用 `seedance26.sql` 与 `seedance26_flash.sql`，查价周期使用 `video_supplier_price_cadence.sql`。仅在隔离测试库中运行。
