import { imageResolutionSpec, imageRatioKeys, imageSelectedPricingLabel, isRetiredImageModel } from "./provider.js";
import { imageReferenceLimits } from "./referenceImage.js";

export const IMAGE_RECIPES = [
  { id: "turnaround", title: "角色三视图", ratio: "landscape_16_9",
    prompt: "以参考图中的同一角色为原型，横向并排绘制正面、正侧面和背面三张全身视图。统一站姿、头身比例、发型、服装结构、配色与材质。三人等高，脚底对齐，头脚完整，浅灰纯色背景，不添加文字。" },
  { id: "emotions", title: "表情九宫格", ratio: "square_1_1",
    prompt: "按等宽等高的 3×3 九宫格绘制参考角色的九种表情。按从左到右、从上到下的顺序，分别表现微笑、大笑、惊讶、害羞、困惑、生气、难过、得意和困倦。保持角色五官、发型和画风统一，每格为居中半身近景，留出切分边距，不加文字或边框。" },
  { id: "costume", title: "角色换装", ratio: "portrait_3_4",
    prompt: "为参考图中的角色换上一套米白色风衣、深色衬衣和棕色短靴。保持脸型、五官、发型和身材一致，保留原画风和光照，让衣服褶皱贴合当前姿态，完整展示新造型。" },
  { id: "design", title: "角色设定图", ratio: "landscape_4_3",
    prompt: "基于参考角色制作角色设定页。左侧放置完整全身主视图，右侧有序排布面部、配饰和服装细节特写，底部排列提取的主色块。忠实保持角色特征与画风，留白清晰，不添加无关文字。" },
  { id: "angles", title: "多机位", ratio: "landscape_16_9",
    prompt: "以参考图为同一场景，绘制等宽等高的 2×2 四机位画面。依次为正面中景、侧面近景、高角度俯拍和背面全景。保持主体、动作、服装、光源和空间关系一致，只改变摄影机位置，画面独立，不加文字。" },
  { id: "storyboard", title: "连续分镜", ratio: "landscape_16_9",
    prompt: "用参考图的主体、环境和色调绘制一页连续六格分镜，三列两行等分。按阅读顺序讲述主体在远处发现一束光、停步、望向光源、走近、伸手触碰、光照亮四周的过程。保持造型与空间连续，用景别变化推进故事，无字幕。" },
  { id: "background", title: "背景替换", ratio: "",
    prompt: "保留参考图的主体、造型、材质、姿势和构图，将背景换为雨后街道与暖色路灯。匹配主体边缘、光线、透视和接触阴影，避免出现多余主体。" },
  { id: "style", title: "风格转换", ratio: "",
    prompt: "将参考图转绘为细腻的水彩插画，保留原有构图、空间关系、主体特征和色彩层次。用柔和的颜料晕染、纸张纹理和克制的笔触表现光影。" },
  { id: "expand", title: "扩图", ratio: "landscape_16_9", hint: "参考图重绘会改变原图像素。可在提示词里指定扩展方向。",
    prompt: "以参考图为画面中心，向左右自然延伸场景，补全被裁切的环境。保留主体的造型和原有细节，统一透视、光照和纹理，不拉伸原图，不重复主体。" },
  { id: "detail", title: "画质增强", ratio: "", hint: "通过参考图重绘改善细节，无法保证逐像素还原。",
    prompt: "根据参考图重新绘制清晰版本。保留原始构图、人物特征和色彩，减少压缩噪点与边缘锯齿，恢复自然纹理和光影，不添加新物体，不做过度锐化。" },
];

export function recipePlan(recipe, model, currentModel, resolution, imageService, bytes) {
  const spec = imageResolutionSpec(model);
  const platform = imageService.billingMode === "platform";
  const { maxBytes, maxTotalBytes } = imageReferenceLimits(model);
  const limit = Math.min(maxBytes, maxTotalBytes);
  const tier = model === currentModel && spec?.resolutions.includes(resolution) ? resolution : spec?.resolutions[0];
  const ratio = imageRatioKeys(model, imageService).includes(recipe.ratio) ? recipe.ratio : "";
  const reason = !model || isRetiredImageModel(model) || (platform && !spec) ? "请选择可用的图片模型。"
    : spec?.maxReferences === 0 ? "当前模型仅支持文生图，请选择支持参考图的模型。"
    : bytes > limit ? `当前模型的参考图上限为 ${limit / 1024 / 1024} MB，请更换模型或压缩原图。` : "";
  return { reason, ratio, price: reason ? "" : platform ? imageSelectedPricingLabel(model, 1, tier, "png") : "自带 API Key，不扣网站积分" };
}
