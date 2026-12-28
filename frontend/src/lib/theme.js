// One browser-wide preference, independent of sign-in and project data.
export const themeKey = "posterflow.theme.v1";
const oldBackdropKey = "posterflow.backdrop.v1";
const changes = new EventTarget();
let selected;

export const currentTheme = () => selected;

export function subscribeTheme(notify) {
  changes.addEventListener("change", notify);
  return () => changes.removeEventListener("change", notify);
}

function savedTheme() {
  try {
    const value = localStorage.getItem(themeKey);
    if (value === "light" || value === "aurora") return value;
    // Legacy dark mode had a separate choice between two backdrops.
    const backdrop = localStorage.getItem(oldBackdropKey);
    if (backdrop === "aurora") return "aurora";
    if (value === "dark" || backdrop === "original") return "dark";
  } catch { /* Storage can be disabled. */ }
  return "aurora";
}

function applyTheme(value) {
  if (selected === value) return;
  selected = value;
  const light = value === "light";
  const {dataset} = document.documentElement;
  dataset.theme = light ? "light" : "dark";
  dataset.backdrop = value === "aurora" ? "aurora" : "original";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",
    light ? "#f1f5fa" : value === "aurora" ? "#0d1a35" : "#090d14");
  changes.dispatchEvent(new Event("change"));
}

export function setTheme(value) {
  if (!["dark", "light", "aurora"].includes(value)) return;
  applyTheme(value);
  try {
    localStorage.setItem(themeKey, value);
    localStorage.removeItem(oldBackdropKey);
  } catch { /* Still usable in this tab. */ }
}

applyTheme(savedTheme());
window.addEventListener("storage", event => {
  if (event.key === themeKey || event.key === oldBackdropKey || event.key === null) applyTheme(savedTheme());
});
