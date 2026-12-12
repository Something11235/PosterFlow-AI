<div align="center">

# PosterFlow AI

**从一句故事梗概，到有画面、对白和配乐的短片。**

在同一个工作台里画图、做视频、配音、写歌，也可以和角色续写故事，或把资料做成可编辑的 PPT。

[在线体验](https://www.posterflow-ai.xyz/) · [创作画布](https://www.posterflow-ai.xyz/?area=canvas) · [作品广场](https://www.posterflow-ai.xyz/?area=community) · [模型一览](https://www.posterflow-ai.xyz/?area=models) · [界面总览](docs/screenshots/showcase/overview.png)

</div>

![《追光旅行》示例项目在成片工作台中预览，时间线上排列着六段镜头和背景音乐](docs/screenshots/showcase/film-studio.png)

## 用六个镜头讲一个故事

- **先看分镜，再决定拍哪些。**「30 秒剧情短片」模板把故事拆成六镜。生成前可以改提示词、核对预计积分，失败的镜头可以单独重试。
- **让镜头接得上。** 在项目素材库里为多个镜头指定同一版角色或场景图，在节点画布里把上一镜的尾帧接到下一镜。
- **把画面和声音剪到一起。** 视频可直接送去配声。在成片工作台调整顺序、裁剪片段，加入配音、背景音乐和字幕，预览后导出横屏或竖屏 MP4。

| 节点画布 | 项目素材库 |
| --- | --- |
| [![参考图和提示词连接分镜图，视频再连接尾帧与音频节点](docs/screenshots/showcase/creation-canvas.png)](docs/screenshots/showcase/creation-canvas.png) | [![按角色、场景、道具和参考图管理素材版本，为多个镜头选用同一张图](docs/screenshots/showcase/project-library.png)](docs/screenshots/showcase/project-library.png) |

## 也可以从一张图、一首歌开始

| 创作空间 | 你可以做什么 |
| --- | --- |
| [图像创作](https://www.posterflow-ai.xyz/?area=image) | 用多张参考图生成海报或角色设定，在无限画布上圈选局部重绘、标注和对比方案。 |
| [视频创作](https://www.posterflow-ai.xyz/?area=video) | 用文字、首尾帧或多种参考素材生成镜头，也可以编辑和延长已有视频。 |
| [音乐创作](https://www.posterflow-ai.xyz/?area=music) | 用一句灵感或自己的歌词写歌，为故事创作纯音乐。 |
| [音频创作](https://www.posterflow-ai.xyz/?area=audio) | 用 Seed Audio 1.5 为视频配声、翻配对白、朗读文稿或分离音轨。 |
| [AI 酒馆](https://www.posterflow-ai.xyz/?area=tavern) | 导入角色卡和世界书，续写剧情，把对话里的场景变成插画或配乐。 |
| [一键 PPT](https://www.posterflow-ai.xyz/?area=ppt) | 根据主题或资料生成演示稿，也能只改已有 PPTX 中指定的几页。 |
| [作品广场](https://www.posterflow-ai.xyz/?area=community) | 分享作品和提示词，直接点赞、收藏，或把公开的创作设置带回工作台做同款。 |

| 视频配声 | 作品广场 |
| --- | --- |
| [![为海上航行的镜头描述风声、海浪和鸟鸣](docs/screenshots/showcase/audio-workspace.png)](docs/screenshots/showcase/audio-workspace.png) | [![作品广场示例，未上传封面的作品自动分配插画封面](docs/screenshots/showcase/community.png)](docs/screenshots/showcase/community.png) |

支持平台积分，部分功能也可使用自己的 API Key。画布项目与个人素材保存在当前浏览器，重要作品请及时导出。

[本地运行与部署](docs/self-hosting.md) · [反馈建议](https://github.com/Something11235/PosterFlow-AI/issues) · [安全说明](SECURITY.md)

## 许可协议

项目源码和自有文档采用 [PolyForm Noncommercial License 1.0.0](LICENSE)。在许可范围内可用于非商业学习、使用、修改和分享。分发时请保留许可证或其链接，以及 [NOTICE.md](NOTICE.md) 中的必要版权声明。经营收费网站、销售会员或积分等商业用途须另行取得授权。

[第三方代码与素材](THIRD_PARTY_NOTICES.md) 遵循各自的许可。生成作品的使用范围取决于适用法律、模型服务条款及输入素材授权。完整条款以英文 [LICENSE](LICENSE) 为准。
