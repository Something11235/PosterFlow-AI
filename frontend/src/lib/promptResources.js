export const IMAGE_PROMPT_RESOURCE = { label: '图片转提示词生成器', href: 'https://imagetoprompt.org/zh' };
export const MUSIC_PROMPT_RESOURCE = { label: 'AI 音乐提示词与歌曲创意', href: 'https://www.musiccreator.ai/zh/docs/song-prompt/500-ai-music-prompts' };
export const MODEL_GALLERY = { label: '亿模亿样 · 作品库', href: 'https://gallery.arenaofbias.icu/' };
const imageResources = [
  { label: 'GPT Image 2 提示词库', href: 'https://gpt-image2.canghe.ai/' },
  { label: 'GPT Image 2 灵感社区', href: 'https://awesome.gptimage2.asia/' },
  { label: '二次元风格提示词参考', href: 'https://www.krene.com/prompt' },
  IMAGE_PROMPT_RESOURCE,
];
export const PROMPT_GROUPS = [
  { label: '图片', links: imageResources },
  { label: '音乐', links: [MUSIC_PROMPT_RESOURCE] },
  { label: '3D建模', links: [MODEL_GALLERY] },
];
