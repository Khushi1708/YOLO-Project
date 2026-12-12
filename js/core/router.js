/**
 * Hash router: "#/workspace". Each route is { id, title, icon, sepBefore?, mount(root, ctx) -> cleanup? }.
 * `sepBefore` draws a divider above that item in the sidebar. The first route is the default page.
 */
export function createRouter({ routes, outlet, nav, titleEl, ctx }) {
  let cleanup = null;
  let currentId = null;
  let currentQuery = null;

  nav.replaceChildren(
    ...routes.flatMap((r) => {
      const items = [];
      if (r.sepBefore) {
        const sep = document.createElement("li");
        sep.className = "nav-sep";
        sep.setAttribute("role", "presentation");
        items.push(sep);
      }
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "#/" + r.id;
      a.dataset.route = r.id;
      a.title = r.title;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "ic"); svg.setAttribute("aria-hidden", "true");
      const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", "#i-" + r.icon);
      svg.append(use);
      const label = document.createElement("span");
      label.className = "nav-label";
      label.textContent = r.title;
      a.append(svg, label);
      li.append(a);
      items.push(li);
      return items;
    })
  );

  function resolve() {
    const id = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
    return routes.find((r) => r.id === id) || routes[0];
  }

  function render() {
    // In-page anchors such as the "Skip to content" link (#view) are not routes: stay on the current page
    // instead of falling back to the default one.
    if (currentId !== null && location.hash && !location.hash.startsWith("#/")) return;
    const route = resolve();
    const query = location.hash.split("?")[1] || "";
    // Same page and same query: nothing to do. A changed query (e.g. #/workspace?mode=image) re-mounts the page
    // so it can pick up the new setting.
    if (route.id === currentId && query === currentQuery) return;
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    currentId = route.id;
    currentQuery = query;
    outlet.replaceChildren();
    titleEl.textContent = route.title;
    document.title = route.title + " · YOLO Vision";
    nav.querySelectorAll("a").forEach((a) => {
      if (a.dataset.route === route.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    try {
      cleanup = route.mount(outlet, ctx) || null;
    } catch (e) {
      console.error(e);
      outlet.textContent = "This page failed to load. Reload to try again.";
    }
  }

  addEventListener("hashchange", () => { render(); outlet.focus({ preventScroll: true }); });
  return { start: render };
}
