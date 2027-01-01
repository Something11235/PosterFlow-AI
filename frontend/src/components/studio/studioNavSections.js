import { AudioLines, Box, Gamepad2, Image, LayoutGrid, MessageCircle, MessagesSquare, Music2, Presentation, Video, Workflow, createLucideIcon } from "lucide-react";

// Small, single-stroke version of the winged assistant on the overview card.
export const AssistantIcon = createLucideIcon("AgentAssistant", [
  ["path", {d:"M4.8 11.3 1.1 8.7c.3 3.9 1.7 6.2 4.2 7.1", key:"far"}],
  ["path", {d:"M19.6 10.8C19 6.5 16.1 4 12 4 7.3 4 4.5 7.3 4.5 12.3S7.1 20 11.7 20c3.4 0 5.6-1.3 7-3.7", key:"shell"}],
  ["path", {d:"M4.6 12c.4-2.5 2-3.6 5.9-3.5s5.5 1.4 5.1 4.8c-.2 2.8-1.8 4.1-5.5 3.9-3.1-.1-5-1.2-5.4-3.6", key:"visor",strokeWidth:1.4}],
  ["path", {d:"M8.2 11.7v2m4-1.8v2", key:"eyes",strokeWidth:2.1}],
  ["path", {d:"M16 16.6c.4-4.4 4-5.1 6.9-7.9-.4 4.4-2.2 7.4-6.9 7.9Z", key:"wing"}],
]);

export const SHORTCUTS = [
  { id: "home", label: "创作总览", icon: LayoutGrid },
  { id: "agent", label: "Agent", icon: AssistantIcon },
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
