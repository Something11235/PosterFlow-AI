import { AudioLines, Box, Gamepad2, Image, LayoutGrid, MessageCircle, MessagesSquare, Music2, Presentation, Video, Workflow } from "lucide-react";

export const SHORTCUTS = [
  { id: "home", label: "创作总览", icon: LayoutGrid },
  { id: "canvas", label: "创作画布", icon: Workflow },
];

export const CREATION_SECTIONS = [
  {
    section: "primary", number: "01", label: "多媒体创作",
    items: [
      { id: "image", label: "图像创作", icon: Image },
      { id: "video", label: "视频创作", icon: Video },
      { id: "music", label: "音乐创作", icon: Music2 },
      { id: "audio", label: "音频创作", icon: AudioLines },
      { id: "3d", label: "3D 创作", icon: Box },
      { id: "game", label: "游戏创作", icon: Gamepad2 },
    ],
  },
  {
    section: "applications", number: "02", label: "AI 应用",
    items: [
      { id: "chat", label: "AI 对话", icon: MessageCircle },
      { id: "tavern", label: "AI 酒馆", icon: MessagesSquare },
      { id: "ppt", label: "一键 PPT", icon: Presentation },
    ],
  },
];

export const CREATION_LINKS = [...SHORTCUTS, ...CREATION_SECTIONS.flatMap(group => group.items)];

export function restoreNavSections(saved) {
  // Both new sections inherit the former workspace preference on first use.
  return {
    primary: saved?.primary === true,
    applications: (saved?.applications ?? saved?.primary) === true,
    community: saved?.community === true,
    secondary: saved?.secondary === true,
  };
}
