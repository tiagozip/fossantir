(() => {
  const ADMIN_APPS = ["/workspace/control-panel", "/workspace/resource-management"];
  const NAMES = ["Control Panel", "Resource Management"];
  const style = document.createElement("style");
  style.textContent = `${ADMIN_APPS.map((href) => `a[href^="${href}"]`).join(",")}{display:none!important}`;
  const hide = () => {
    for (const el of document.querySelectorAll('[role="menuitem"], [role="option"], li, [class*="application"]')) {
      if (el.dataset.fossantirHidden || el.children.length > 12) continue;
      const text = el.textContent?.trim();
      if (NAMES.includes(text)) {
        el.dataset.fossantirHidden = "";
        el.style.display = "none";
      }
    }
  };
  let queued = false;
  const start = () => {
    document.head.append(style);
    hide();
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        hide();
      });
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
