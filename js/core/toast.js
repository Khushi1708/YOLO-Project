import { el } from "./dom.js";

export function toast(message, kind = "info", ms = 6000) {
  const host = document.getElementById("toasts");
  if (!host) return;
  const t = el("div", { class: "toast" + (kind === "error" ? " err" : "") }, message);
  host.append(t);
  setTimeout(() => t.remove(), ms);
}
