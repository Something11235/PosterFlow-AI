<div align="center">

# PosterFlow AI

**AI 全功能创作工作台**

把一段故事拍成有声短片，或把手边的资料整理成报告、网页和演示稿。

[在线体验](https://www.posterflow-ai.xyz/) · [观看介绍视频](https://www.bilibili.com/video/BV1iDWk6rE3d/) · [浏览作品广场](https://www.posterflow-ai.xyz/?area=community) · [查看模型与价格](https://www.posterflow-ai.xyz/?area=models)

</div>

## 创作总览

PosterFlow AI 把图像、音乐、视频、配音、AI 对话、角色扮演和 PPT 放在同一个工作台里。每个创作空间都能独立使用，作品也能接着往下做。比如，把酒馆里的一段对话画成分镜，用分镜图生成视频，再为镜头配上对白和音乐。

[创作画布](#ai-创作画布) · [图像创作](#图像创作) · [无限画布](#无限画布) · [音乐创作](#音乐创作) · [视频创作](#视频创作) · [音频创作](#音频创作) · [AI 对话](#ai-对话) · [AI 酒馆](#ai-酒馆) · [一键 PPT](#一键-ppt) · [作品广场](#作品广场) · [资料与工具](#资料与工具)

<p align="center">
  <img src="docs/screenshots/showcase/overview.png" width="720" alt="PosterFlow AI 创作总览，展示创作画布、图像、音乐、视频、音频、AI 对话、AI 酒馆、一键 PPT 和作品广场">
</p>

## AI 创作画布

[创作画布](https://www.posterflow-ai.xyz/?area=canvas)把分镜、素材、视频和声音放在同一个项目里。在示例短片《追光旅行》中，一艘白帆船在海上迷航，跟随飞鸟穿过薄雾，终于在天黑前看见港口的灯光。

### 节点画布与分镜工作台

用连线把参考图和提示词交给生图节点，再把分镜图送去生成视频。视频可以接到音频节点配声，也可以提取尾帧，作为下一镜的起点。

![节点画布中，参考图和提示词连接到分镜图，生成的视频分别连接尾帧和音频节点](docs/screenshots/showcase/creation-canvas.png)

**「30 秒剧情短片」模板**将故事安排成六个 5 秒镜头。可以用 AI 拆镜，也可以自己写分镜。生成前能逐镜修改画面和运镜，核对预计积分。某一镜失败时，只需重试那一镜。

| 分镜工作台 | 生成前确认 |
| --- | --- |
| ![《追光旅行》的六镜草稿与单镜编辑区](docs/screenshots/showcase/storyboard.png) | ![生成清单逐镜列出时长和预计积分](docs/screenshots/showcase/storyboard-review.png) |

### 项目素材库与成片工作台

项目素材库按角色、场景、道具和参考素材分类，保留不同版本。如果开场和结尾都出现同一艘白帆船，可以为这两镜指定同一张参考图。

![项目素材库内的海上白帆、群山和星环，右侧可选择引用素材的镜头](docs/screenshots/showcase/project-library.png)

在成片时间线上调整镜头顺序、裁剪片段，加入配音、背景音乐和字幕。整片可以连续预览，导出横屏或竖屏 **MP4**。想把素材交给剪辑师，也可以批量打包下载。

![《追光旅行》成片预览，下方时间线排列着六段镜头和背景音乐](docs/screenshots/showcase/film-studio.png)

## 图像创作

[图像创作](https://www.posterflow-ai.xyz/?area=image)支持文字生图、多图参考、批量生成和局部重绘。做一张短片海报时，可以用一张图确定主角造型，另一张图提供场景和配色，再从多版构图里挑选喜欢的方案。用 **Nano Banana 3** 还可以生成分层 SVG，方便在矢量编辑器里单独调整图形和配色。

![使用 Nano Banana 3 为《追光旅行》设计分层 SVG 徽标](docs/screenshots/showcase/image-workspace.png)

### 无限画布

把本地图片和生成结果并排放在一张画布上，用箭头、文字或画笔标出修改位置。支持选区编辑的模型可以只重绘圈出的部分，完成后可导出选区或整张画布。

![无限画布标注重绘示例，左侧为带箭头和文字标注的原图，右侧为局部重绘结果](docs/screenshots/showcase/infinite-canvas.png)

## 音乐创作

[音乐创作](https://www.posterflow-ai.xyz/?area=music)提供 Suno 和 Flow Music。用一句话描述曲风、情绪和乐器，或填入自己写的歌词。既能创作有人声的歌曲，也能为短片或酒馆故事制作纯音乐，生成后可直接试听和下载。

![音乐创作工作区，为海上航行的短片构思钢琴与弦乐配乐](docs/screenshots/showcase/music-workspace.png)

## 视频创作

[视频创作](https://www.posterflow-ai.xyz/?area=video)可以从一句描述、一张分镜图或一组参考素材开始。根据所选模型，还能指定首尾帧、编辑已有视频或延长镜头。**（可灵）Kling 4.5 Preview** 支持用文字或首尾帧生成 3–45 秒的有声视频。生成的片段也可以直接带到音频创作里配声。

![视频创作工作区，选择可灵 Kling 4.5 Preview，描述白帆船驶向港湾的镜头](docs/screenshots/showcase/video-workspace.png)

## 音频创作

[音频创作](https://www.posterflow-ai.xyz/?area=audio)提供 Seed Audio 1.5，支持**视频配声、文字配音、视频翻配和音轨分离**。同一段海上航行的画面，可以只配风声、浪声和海鸥鸣叫，也可以加入旁白，或为已有对白制作其他语言的版本。

![视频配声界面，可添加参考素材、填写声音说明并选择音频格式](docs/screenshots/showcase/audio-workspace.png)

## AI 对话

[AI 对话](https://www.posterflow-ai.xyz/?area=chat)可以一起阅读多份 PDF、Word 和表格资料，整理要点、撰写文稿或编写代码。比如，把《追光旅行》的梗概交给助手，一次生成 **PDF 分镜提案和 HTML 展示页**，单独下载或打包带走。也支持生成 Python 脚本、Word、Markdown 和纯文本文件。

![AI 对话工作区，准备将短片梗概整理成分镜提案和展示网页](docs/screenshots/showcase/chat-workspace.png)

可选 GPT-6.3 Astra、GPT-6.2 Sol 和 DeepSeek 4.1 Flash，也能接入自己的中转站。长对话会自动整理早期内容，原文仍可查看。历史记录支持按需勾选或全部导出为 Markdown 和 JSON。

## AI 酒馆

[AI 酒馆](https://www.posterflow-ai.xyz/?area=tavern)里可以和内置角色对话，也能创建自己的角色，导入角色卡与世界书。通过人设、剧情记忆和故事分支探索不同走向，还能把喜欢的一幕带去生图，为故事制作专属背景和配乐。

![AI 酒馆的角色大厅、角色卡和最近对话入口](docs/screenshots/showcase/tavern-workspace.png)

## 一键 PPT

[一键 PPT](https://www.posterflow-ai.xyz/?area=ppt)可以根据主题、模板或参考资料生成大纲和演示稿。小组汇报已有底稿时，也能打开原来的 PPTX，**只修改自己负责的几页**，保留其他页面，导出后继续用 PowerPoint 编辑。

![一键 PPT 的演示稿生成设置、已有 PPT 修改入口与页面预览](docs/screenshots/showcase/ppt-workspace.png)

## 作品广场

在[作品广场](https://www.posterflow-ai.xyz/?area=community)分享图片、音乐、视频、角色卡、世界书和提示词。浏览时可直接点赞、收藏，打开详情还能查看作者公开的提示词和参数，用「做同款」带回工作台继续创作。

![作品广场示例，六条提示词分别使用不同的预设插画封面](docs/screenshots/showcase/community.png)

## 资料与工具

### 创作素材与灵感

[创作素材](https://www.posterflow-ai.xyz/?area=materials)把角色参考图、风格提示词和个人预设放在一起。喜欢的角色可直接加入生图参考或无限画布，常用画风也可以改写后另存。侧栏的「创作灵感」与「酒馆资源」还收录了提示词、角色卡和世界书资源。

| 角色参考图 | 风格化提示词 |
| --- | --- |
| ![角色素材预览及一键加入参考图和画布的入口](docs/screenshots/showcase/character-materials.png) | ![根据示例图挑选画风，编辑并复用风格提示词](docs/screenshots/showcase/style-prompts.png) |

### 模型一览与历史记录

[模型一览](https://www.posterflow-ai.xyz/?area=models)可按创作类型筛选、按名称搜索，对比模型能力和积分价格。历史记录可以找回保留期内的提示词和创作设置，生图任务可以查看进度和已有结果。

![模型一览按图像、音乐、视频、音频和 PPT 分类，展示各模型的能力与价格](docs/screenshots/showcase/models.png)

## 使用与交流

- **积分与自带 Key**　平台模式使用网站积分。支持自定义服务的功能也可以使用自己的 API Key，费用由所选服务收取。勾选「记住我的配置」后，可在同一浏览器恢复服务设置和计费方式。
- **作品保存**　画布项目、个人素材、AI 对话、酒馆聊天和 PPT 草稿保存在当前浏览器。换设备或清理浏览器数据前，请先导出重要内容。
- **邀请与反馈**　好友通过邀请码注册后，每次成功兑换积分，你可获得兑换额度 10% 的奖励积分。欢迎通过侧栏的 QQ 交流群或 [GitHub Issues](https://github.com/Something11235/PosterFlow-AI/issues) 交流创作经验和反馈问题。

[本地运行与部署](docs/self-hosting.md) · [安全说明](SECURITY.md)

## 许可协议

项目源码和自有文档采用 [PolyForm Noncommercial License 1.0.0](LICENSE)。在许可范围内可用于非商业学习、使用、修改和分享。分发时请保留许可证或其链接，以及 [NOTICE.md](NOTICE.md) 中的必要版权声明。经营收费网站、销售会员或积分等商业用途须另行取得授权。

[第三方代码与素材](THIRD_PARTY_NOTICES.md) 遵循各自的许可。生成作品的使用范围取决于适用法律、模型服务条款及输入素材授权。完整条款以英文 [LICENSE](LICENSE) 为准。
