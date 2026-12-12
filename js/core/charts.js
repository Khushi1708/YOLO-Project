/**
 * Chart.js (self-hosted in vendor/chart/) configuration for the dashboard.
 * The builders only return plain config objects, so they can be tested without a canvas.
 */

export const chartsAvailable = () => typeof globalThis.Chart === "function";

const css = (name, fallback) => {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch { return fallback; }
};

/** Colours come from the active theme's CSS variables so charts match dark and light mode. */
export function chartTheme() {
  return {
    text: css("--muted", "#9AA7BD"),
    strong: css("--text", "#F8FAFC"),
    grid: css("--line", "rgba(148,163,184,0.16)"),
    surface: css("--surface", "#111827"),
    bar: css("--chart-bar", "#6366F1"),
    other: css("--chart-other", "#64748B"),
    font: css("--font", "system-ui, sans-serif"),
  };
}

export const prefersReducedMotion = () => {
  try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

const base = (theme, motion) => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: motion ? { duration: 450 } : false,
  font: { family: theme.font },
});

/** Detections per day (bars). `buckets` come from dailyBuckets(). */
export function activityChartConfig(buckets, theme, motion = true) {
  const labels = buckets.map((b) => new Date(b.ts).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
  return {
    type: "bar",
    data: {
      labels,
      datasets: [{ label: "Detections", data: buckets.map((b) => b.detections), backgroundColor: theme.bar, borderRadius: 4, maxBarThickness: 30 }],
    },
    options: {
      ...base(theme, motion),
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => `${c.parsed.y.toLocaleString("en-US")} ${c.parsed.y === 1 ? "detection" : "detections"}`,
            afterLabel: (c) => { const n = buckets[c.dataIndex].sessions; return `${n} ${n === 1 ? "session" : "sessions"}`; },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { color: theme.text, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } },
        y: { beginAtZero: true, border: { display: false }, grid: { color: theme.grid }, ticks: { color: theme.text, precision: 0, maxTicksLimit: 5 } },
      },
    },
  };
}

/** Share of detections per class (doughnut). `items` come from topClasses(). */
export function distributionChartConfig(items, theme, colorFor, motion = true) {
  return {
    type: "doughnut",
    data: {
      labels: items.map((i) => i.name),
      datasets: [{
        data: items.map((i) => i.count),
        backgroundColor: items.map((i) => (i.other ? theme.other : colorFor(i.name))),
        borderColor: theme.surface,
        borderWidth: 2,
      }],
    },
    options: {
      ...base(theme, motion),
      cutout: "64%",
      plugins: {
        legend: { position: "bottom", labels: { color: theme.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: "rect", padding: 14 } },
        tooltip: {
          callbacks: {
            label: (c) => {
              const it = items[c.dataIndex];
              return `${it.count.toLocaleString("en-US")} detections (${(it.share * 100).toFixed(1)}%)`;
            },
          },
        },
      },
    },
  };
}
