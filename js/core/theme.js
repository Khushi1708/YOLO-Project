const mq = matchMedia("(prefers-color-scheme: light)");
let current = "dark";

export function applyTheme(theme) {
  current = theme;
  const resolved = theme === "system" ? (mq.matches ? "light" : "dark") : theme;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = resolved === "light" ? "#F3F5FA" : "#0B1020";
}

mq.addEventListener("change", () => { if (current === "system") applyTheme("system"); });
