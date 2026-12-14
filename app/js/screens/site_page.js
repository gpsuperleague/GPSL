/** Opens an app page copy inside the app shell. Website nav stays hidden. */

const PAGE_RE = /^[A-Za-z0-9_.-]+\.html(?:[?#][A-Za-z0-9_=&%#.-]*)?$/;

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
        src="pages/${safe}"
      ></iframe>
    </section>
  `;
}
