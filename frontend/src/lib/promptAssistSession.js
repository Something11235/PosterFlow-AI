import { createContext } from "react";

export const PromptAssistSession = createContext({});

export function promptSkillNames(target) {
  const skills = ["prompt-engineering-patterns"];
  if (target === "image" || target === "video") skills.push(`short-drama-${target}-prompts`);
  return skills;
}
