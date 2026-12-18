# 供应商报价与结算

## 生效范围

- 视频创作和创作画布的 14 款视频模型共用 [APIMart 付费档报价](https://api.apimart.ai/api/pricing/model?model=seedance-2.0-mini)。每款模型每 15 分钟检查一次，画布和视频工作区共用前端缓存。最终扣款依据[任务查询](https://docs.apimart.ai/cn/api-reference/tasks/status)返回的实际费用和建单时的换算规则。账户专属优惠可能使实际费用与预估不同。
- [Muse Video 2.0 Ext](https://docs.apimart.ai/cn/api-reference/videos/muse-video-ext/generation) 按 720P 时长预估，按实际费用结算。上线前在 APIMart 后台为正式站 API Key 开通 `muse-video-2-ext`。
- Seedance 2.0 Mini 新任务按美元费用 × 7 × 1.2 ÷ 0.38 换算，向上取到半积分。预留金额用预计费用的 1.6 倍再换算取整。例如 720P 无参考视频生成 10 秒，按每秒 0.0390344 美元估算，预估 9 积分，预留 14 积分。如果最终费用相同，退回 5 积分。费用缺失或矛盾时等待核实。历史固定价任务保留原价。
- 平台 AI 对话、酒馆对话与摘要、提示词助写与反推、画布拆镜和 PPT 文稿及对话每 5 分钟同步一次 [BuyToken 公开分组价](https://api.buytoken.work/api/v1/pricing?model=gpt-6.3-astra,gpt-6.2-sol,deepseek-v4.1-flash)。GPT 使用 `codex-plus号池-稳定`，DeepSeek 使用 `deepseek-promotion`。切换正式 Key 所属分组时，需同步核对分组 ID。
- 文字请求创建时锁定每百万 Token 的分组人民币单价 × 15。结算使用实际 Token 数，普通输入扣除独立计费的缓存读写，四项合计后向上取到 0.0001 积分。自动切换模型仅收最终有效结果一次。画布与 PPT 固定使用 DeepSeek 高峰成本，其余按建单时段。北京时间工作日 09:00–12:00、14:00–18:00 为高峰。节假日和调休配置覆盖到 2027 年，后续按年度通知更新 `private.buytoken_peak`。
- 用户自带 Key 不扣站内积分。图像、音乐和音频生成的价格保持原样。

## 发布与核对

1. 依次应用 20261218 的 `010000_seedance_mini_actual_cost`、`020000_supplier_price_sync`、`030000_video_live_estimates`、`040000_text_price_snapshots`、`050000_muse_video`、`060000_admin_ai_chat_overview` 和 `070000_admin_overview_fast` 七份迁移，再发布后端和前端。计时任务依赖 pg_cron 和 extensions.http_get，使用公开网址，不发送任何 Key 或用户内容。
2. 检查 `cron.job` 中的 `posterflow-supplier-prices`。等待一个完整周期后，用数据库管理权限执行下方只读查询。正常情况下共 15 行，最近刷新时间都有值且错误列为空。
3. 核对视频工作区与画布相同参数的预估和预留，检查文本配置和新请求价格快照。服务端展示价格缓存 60 秒。调价前创建的请求继续沿用原快照。报价异常时保留最近一次有效价，首次成功前沿用内置价。

```sql
select model, refreshed_at, checked_at, last_error
from private.supplier_price_cards
order by slot;
```

SQL 验收脚本位于 `supabase/tests/`，文件名与以上七份迁移的英文部分相同。仅在隔离测试库中运行。
