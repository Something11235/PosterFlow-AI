# HappyWan 视频模型

| 显示名称 | APIMart 模型 ID | 视频列表位置 |
| --- | --- | --- |
| HappyWan Prime | `happywan-prime` | 第 1 项，默认角标“新” |
| HappyWan Standard | `happywan` | 第 2 项，默认角标“新” |

两个型号使用同一组生成参数。Prime 是优速版。正式站发布前，请在 APIMart 后台为 `APIMART_VIDEO_API_KEY` 对应的密钥开通表中两个 ID。[Prime 规格与价格](https://apimart.ai/zh/model/happywan-prime) · [Standard 规格与价格](https://apimart.ai/zh/model/happywan)

## 创作方式

| 场景 | 设置 |
| --- | --- |
| 文生视频 | 选择自动，填写提示词。最多 20,000 个字符 |
| 首尾帧 | 选择自动，指定一张首帧、一张尾帧或两者各一张。仅有尾帧时也可提交 |
| 多模态参考 | 图片最多 50 张，视频、音频各最多 10 段。视频和音频每段 2–45 秒，每一类分别合计最多 45 秒。纯图片参考使用明确的参考图角色 |
| 视频编辑 | 加入源视频。画幅为自适应，输出时长由模型决定 |
| 视频延长 | 加入源视频，画幅为自适应。在提示词中说明向前、向后或双向延长。此模式支持图片和视频素材 |

视频工作台默认生成 5 秒、1080P 的视频并开启声音。可选 480P、720P、1080P，固定时长 2–45 秒或自动时长。支持六种固定画幅与自适应，可设置水印、返回尾帧和内容预检查。上传素材通过限时签名链接提供给 APIMart。生成接口为 `POST /v1/videos/generations`，提交后通过 `GET /v1/tasks/{task_id}` 查询结果。[APIMart 接口文档](https://docs.apimart.ai/cn/api-reference/videos/happywan/generation)

## 积分

提交前按所选分辨率和输入、输出视频时长估算并预留积分。Standard 的输入和输出使用同一秒价，Prime 分别计算输入和输出。自动时长按最多 45 秒输出预估。图片和参考音频不增加计费秒数。平台按成功任务的实际美元费用 × 7 ÷ 0.38 × 1.2 结算，向上取到 0.5 积分。自带 Key 模式由对应视频服务结算。
