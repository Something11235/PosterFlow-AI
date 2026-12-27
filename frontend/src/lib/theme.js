// Keep chrome preferences independent of sign-in and project content.
export const themeKey = "posterflow.theme.v1";
export const currentTheme = () => document.documentElement.dataset.theme === "light" ? "light" : "dark";
const changes = new EventTarget();
export function subscribeTheme(notify) {
  changes.addEventListener("change", notify);
  return () => changes.removeEventListener("change", notify);
}

function applyTheme(value) {
  const light = value === "light";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f1f5fa" : "#090d14");
  changes.dispatchEvent(new Event("change"));
}

export function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem(themeKey, next); } catch { /* Still usable in this tab. */ }
}

try { applyTheme(localStorage.getItem(themeKey)); } catch { /* Dark by default. */ }
window.addEventListener("storage", event => {
  if (event.key === themeKey || event.key === null) applyTheme(event.newValue);
});
