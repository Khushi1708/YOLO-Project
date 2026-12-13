import { Store } from "./core/store.js";
import { applyTheme } from "./core/theme.js";
import { createRouter } from "./core/router.js";
import { toast } from "./core/toast.js";
import { Activity } from "./core/activity.js";
import { Engine } from "./inference/engine.js";
import { dashboard } from "./modules/dashboard.js";
import { workspace } from "./modules/workspace.js";
import { models } from "./modules/models.js";
import { settings } from "./modules/settings.js";

const DEFAULT_MODEL = "models/yolov8n.onnx";
const UI_KEY = "yolovision.ui.v1";

const store = new Store();
applyTheme(store.get().theme);

const engine = new Engine();
engine.backendPref = () => store.get().backend;
const activity = new Activity({ isEnabled: () => store.get().recordActivity });
const ctx = { engine, store, toast, activity };

// Save a running session if the tab is closed or navigated away.
addEventListener("pagehide", () => activity.end());

/* ---------- sidebar: icon-only on tablets, or when the user collapses it ---------- */
const appEl = document.querySelector(".app");
const collapseBtn = document.getElementById("collapse");
const tablet = matchMedia("(min-width: 761px) and (max-width: 1040px)");
const phone = matchMedia("(max-width: 760px)");
let collapsed = false;
try { collapsed = JSON.parse(localStorage.getItem(UI_KEY) || "{}").collapsed === true; } catch { /* storage blocked */ }

function applyRail() {
  const rail = !phone.matches && (collapsed || tablet.matches);
  appEl.toggleAttribute("data-rail", rail);
  collapseBtn.setAttribute("aria-pressed", String(collapsed));
  collapseBtn.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
  collapseBtn.querySelector("span").textContent = collapsed ? "Expand" : "Collapse";
}
collapseBtn.addEventListener("click", () => {
  collapsed = !collapsed;
  try { localStorage.setItem(UI_KEY, JSON.stringify({ collapsed })); } catch { /* storage blocked */ }
  applyRail();
});
tablet.addEventListener("change", applyRail);
phone.addEventListener("change", applyRail);
applyRail();

/* ---------- theme toggle (dark <-> light; the Settings page also offers “match my device”) ---------- */
document.getElementById("themeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  store.set({ theme: next });
  applyTheme(next);
});

/* ---------- model status pill ---------- */
const pill = document.getElementById("modelPill");
const pillText = document.getElementById("modelPillText");
const retry = document.getElementById("modelRetry");

engine.onStatus((s) => {
  pill.dataset.state = s.state;
  retry.hidden = s.state !== "error";
  if (s.state === "loading") pillText.textContent = `Loading model ${Math.round(s.progress * 100)}%`;
  else if (s.state === "ready") pillText.textContent = `${engine.model.name} ready · ${engine.model.runtime.backendId === "webgpu" ? "WebGPU" : "WASM"}`;
  else if (s.state === "error") pillText.textContent = "Model failed to load";
  else pillText.textContent = "Starting";
});

function loadDefaultModel() {
  engine.load(DEFAULT_MODEL).catch((err) => {
    console.error(err);
    toast(engine.status.message, "error", 9000);
  });
}
retry.addEventListener("click", loadDefaultModel);

/* ---------- routing ---------- */
createRouter({
  routes: [dashboard, workspace, { ...models, sepBefore: true }, settings],
  outlet: document.getElementById("view"),
  nav: document.getElementById("nav"),
  titleEl: document.getElementById("pageTitle"),
  ctx,
}).start();

loadDefaultModel();
