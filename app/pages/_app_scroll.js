(function () {
  function nearestScroller(node) {
    let el = node instanceof Element ? node : node && node.parentElement;
    while (el && el !== document.documentElement) {
      const style = getComputedStyle(el);
      const oy = style.overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 2) {
        return el;
      }
      el = el.parentElement;
    }
    return document.body && document.body.scrollHeight > document.body.clientHeight + 2
      ? document.body
      : null;
  }

  let startX = 0;
  let startY = 0;
  let scroller = null;

  document.addEventListener(
    "touchstart",
    function (e) {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      scroller = nearestScroller(e.target);
    },
    { passive: true }
  );

  document.addEventListener(
    "touchmove",
    function (e) {
      if (e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.abs(dx) > Math.abs(dy)) return;
      // Keep a small finger move as a tap so Check in and other buttons still fire.
      if (dy < 12) return;
      if (scroller && scroller.scrollTop > 0) return;
      e.preventDefault();
    },
    { passive: false }
  );
})();
