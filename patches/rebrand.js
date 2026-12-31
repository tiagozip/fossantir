(() => {
  const logo = new URL(document.currentScript?.src ?? location.href).searchParams.get("logo") ?? "cat-bowtie";
  const OURS = `/fossantir/api/settings/logo.svg?variant=${encodeURIComponent(logo)}`;
  const PLTCORP_MARK = "PHN2ZyB2aWV3Qm94PSIwIDAgMTggMjMi";
  const swap = (img) => {
    if (img.tagName === "IMG" && typeof img.src === "string" && img.src.includes(PLTCORP_MARK)) {
      img.src = OURS;
    }
  };
  const scan = (root) => {
    if (root.tagName === "IMG") swap(root);
    root.querySelectorAll?.("img").forEach(swap);
  };
  const mo = new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
  });
  const start = () => {
    scan(document.documentElement);
    mo.observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  const fixTitle = () => { if (/palantir/i.test(document.title)) document.title = "fossantir"; };
  fixTitle();
  setInterval(fixTitle, 1000);
})();
