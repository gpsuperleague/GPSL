/** Natter stays inside the app shell. The existing Natter page does the posting. */
export function renderNatter(root) {
  root.innerHTML = `
    <section class="screen screen-natter">
      <iframe
        class="natter-frame"
        title="Natter"
        src="pages/natter.html?v=20261218-natter-admin-1500"
      ></iframe>
    </section>
  `;
}
