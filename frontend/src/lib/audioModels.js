export const AUDIO_MODELS = [
  {
    id: "seed-audio-1.5",
    name: "Seed Audio 1.5",
    maker: "ByteDance Seed",
    summary: "文字配音、视频配声、多语言翻配与音轨分离",
    available: true,
    modes: ["reference", "text", "dubbing", "separate"],
    defaultMode: "reference",
  },
];

export const DEFAULT_AUDIO_MODEL = AUDIO_MODELS[0].id;

export function getAudioModel(id) {
  return AUDIO_MODELS.find(model => model.id === id);
}
