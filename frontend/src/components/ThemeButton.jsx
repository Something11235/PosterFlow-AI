import React, { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { currentTheme, subscribeTheme, toggleTheme } from "../lib/theme";

export default function ThemeButton() {
  const light = useSyncExternalStore(subscribeTheme, currentTheme) === "light";
  const Icon = light ? Moon : Sun;
  const label = light ? "切换到暗色模式" : "切换到浅色模式";
  return <button type="button" className="pf-theme-button" title={label} aria-label={label} onClick={toggleTheme}>
    <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
  </button>;
}
