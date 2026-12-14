/** Stop a downward finger move from becoming pull-to-refresh. */

function nearestScroller(node) {
  let el = node instanceof Element ? node : node?.parentElement;
  while (el && el !== document.documentElement) {
    const style = getComputedStyle(el);
    const oy = style.overflowY;
    if ((oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 2) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

export function installScrollGuard(root = document) {
  let startX = 0;
  let startY = 0;
  let scroller = null;

  root.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      scroller = nearestScroller(e.target);
    },
    { passive: true }
  );

  root.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.abs(dx) > Math.abs(dy)) return;
      // A tap often moves a few pixels. Cancelling that move stops the button
      // click, so only hold a clear downward pull. Finger moving down is how
      // you scroll back up. At the top, that pull is what the phone treats as
      // refresh, so hold it unless the list can move.
      if (dy < 12) return;
      if (scroller && scroller.scrollTop > 0) return;
      e.preventDefault();
    },
    { passive: false }
  );
}
