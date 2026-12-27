# Seedance 2.6 与 2.6 Flash 接入与验证

[APIMart 模型页](https://apimart.ai/zh/model/seedance-2-6) · [生成接口](https://docs.apimart.ai/cn/api-reference/videos/seedance-2-6/generation) · [报价与结算](supplier-pricing.md)

在 APIMart 后台为正式站使用的 Key 分别开通 `seedance-2-6` 和 [`seedance-2-6-flash`](https://apimart.ai/zh/model/seedance-2-6-flash)。服务端沿用 `APIMART_VIDEO_API_KEY`，向 `POST /v1/videos/generations` 发送所选型号的 ID。页面能加载不能证明供应商已授权。

## 选择与兼容

- 新进入视频创作时，平台选中 Seedance 2.6，默认 720p、5 秒、自适应画幅。默认列表中，2.6 和 2.6 Flash 分列第一、第二位，均显示 NEW。读取旧排序时，若缺 2.6 则补到首位，若缺 Flash 则补在 2.6 之后。保留原有其他型号的相对顺序。管理员以后仍能调整顺序和取消角标。
- 保留自带 Key 的有效型号、历史参数和本次编辑内容。旧接口省略模型的兼容逻辑保持不变。2.5 的样片与转正式片只在原型号使用。
- 原版支持 720p、1080p、4K，Flash 支持 480p、720p、1080p。两者均可指定 4–30 秒或使用自动时长。参考、编辑、延长按模式检查画幅和时长。1080p 与 4K 成片若受浏览器解码限制，可下载至支持 10 位 H.265 的播放器查看。
- 原版最多 30 张图片、10 段视频、10 段音频。Flash 最多 10 张图片、5 段视频、5 段音频。Flash 指定首帧或首尾帧时不能同时使用普通参考图。单张图片小于 30 MB，单段视频最多 200 MB，单段音频最多 15 MB。音频、视频各自合计最多 30 秒。指定首尾帧使用自适应画幅，不能混入视频或音频。

## 发布和回归

1. 在隔离库依次加载迁移，执行 `supabase/tests/seedance26.sql` 和 `supabase/tests/seedance26_flash.sql`。核对 `begin_seedance26_job` 和 `apply_seedance26_job` 仅允许服务端调用。验证同一请求重复提交、价格快照、暂停、缺失费用等待核实、失败退款与自带 Key 不扣平台积分。
2. 应用升级前比对生产迁移记录，确认新增型号的定价槽位空闲。原版使用 14，Flash 使用 15。已有同名迁移时先比对内容。核验价格卡、任务约束、旧轮询入口与管理端统计。应用回退时保留既有订单、账本和兼容函数。
3. 查看 `/api/video/config` 的 `model`、`models[0]` 和 `models[1]`，以及 `/api/model-badges` 的角标和排序。在桌面与手机检查视频创作、模型一览和画布。切换到旧型号再切回，确认当前表单可恢复。验证实际生成需使用已开通的账号，会产生费用。
