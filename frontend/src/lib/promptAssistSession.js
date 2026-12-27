import { createContext } from "react";

export const PromptAssistSession = createContext({});
// Tavern provides a request function, never the connected service's credentials.
export const TavernPromptAssist = createContext(null);

export function promptSkillNames(target) {
  const skills = ["prompt-engineering-patterns"];
  if (target === "image" || target === "video") skills.push(`short-drama-${target}-prompts`);
  return skills;
}
