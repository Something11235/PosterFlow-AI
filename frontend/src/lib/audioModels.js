export const SEED_TTS_MODEL = "doubao-seed-tts-3.0";
// Video dubbing, audio canvas nodes and custom connections use Seed Audio.
export const DEFAULT_AUDIO_MODEL = "seed-audio-1.5";

export const AUDIO_MODELS = [
  {
    id: SEED_TTS_MODEL,
    name: "Seed TTS 3.0",
    maker: "ByteDance Seed",
    summary: "选择音色朗读文本，调节语速与音量，生成 MP3。仅支持平台积分。",
    pricing: "按计费字符结算，汉字计 2 个，其余计 1 个。每次按 0.05 积分向上取整。",
    available: true,
    modes: ["tts"],
    defaultMode: "tts",
    platformOnly: true,
  },
  {
    id: DEFAULT_AUDIO_MODEL,
    name: "Seed Audio 1.5",
    pricing: "按实际用量结算，每次按 0.05 积分向上取整。分轨按各轨时长之和计费。",
    maker: "ByteDance Seed",
    summary: "文字配音、视频配声、多语言翻配与音轨分离",
    available: true,
    modes: ["reference", "text", "dubbing", "separate"],
    defaultMode: "reference",
  },
];

export function getAudioModel(id) {
  return AUDIO_MODELS.find(model => model.id === id);
}
