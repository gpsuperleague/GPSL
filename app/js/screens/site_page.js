/** Opens an app page copy inside the app shell. Website nav stays hidden. */

const PAGE_RE = /^[A-Za-z0-9_.-]+\.html(?:[?#][A-Za-z0-9_=&%#.-]*)?$/;

function appCopySrc(file) {
  return `pages/${file}`;
}

function keepFrameOnAppCopy(iframe) {
  try {
    const win = iframe.contentWindow;
    const path = String(win?.location?.pathname || "");
    const file = path.split("/").pop() || "";
    if (!/\.html$/i.test(file)) return;
    if (/\/app\/pages\//i.test(path)) return;
    const next = `${file}${win.location.search || ""}${win.location.hash || ""}`;
    if (!PAGE_RE.test(next)) return;
    iframe.src = appCopySrc(next);
  } catch {
    /* Frame may be mid-navigation. */
  }
}

export function renderSitePage(root, { page } = {}) {
  const file = String(page || "").trim();
  const safe = PAGE_RE.test(file) ? file : "";
  if (!safe) {
    root.innerHTML = `<section class="screen"><p class="empty">That page is not available in the app.</p></section>`;
    return;
  }
  const title = safe.replace(/[?#].*$/, "").replace(/\.html$/i, "").replace(/_/g, " ");
  root.innerHTML = `
    <section class="screen screen-page">
      <iframe
        class="page-frame"
        title="${title}"
        src="${appCopySrc(safe)}"
      ></iframe>
    </section>
  `;
  const iframe = root.querySelector(".page-frame");
  iframe?.addEventListener("load", () => keepFrameOnAppCopy(iframe));
}
