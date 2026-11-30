const PANELS = '.screen > .panel, .modal-backdrop > .modal';
const SHORT_LANDSCAPE = '(orientation: landscape) and (max-height: 540px)';
const SHORT_LOBBY = '(orientation: landscape) and (max-height: 600px)';
const MIN_ZOOM = 0.28;
const LOBBY_FIT_BUFFER = 2;

// Rotated phones shrink menus to fit the screen instead of scrolling them
export function startPanelFit() {
  if (typeof window === 'undefined' || !window.ResizeObserver || !window.matchMedia) return;
  const mq = window.matchMedia(SHORT_LANDSCAPE);
  const lobbyMq = window.matchMedia(SHORT_LOBBY);
  const clear = (el) => {
    el.style.zoom = '';
    el.style.width = '';
    el.style.maxHeight = '';
    delete el.dataset.fitW;
  };
  const fit = (el, reset) => {
    const lobby = el.matches('.lobby:not(.activity-lobby)');
    const fits = (lobby ? lobbyMq : mq).matches;
    if (reset || !fits) clear(el);
    if (!fits) return;
    const style = getComputedStyle(el);
    if (style.getPropertyValue('--panel-fit').trim() === 'scroll') return clear(el);
    const zoom = parseFloat(el.style.zoom) || 1;
    if (!el.dataset.fitW) el.dataset.fitW = style.width;
    const modal = el.classList.contains('modal');
    const measuredHeight = lobby ? Math.ceil(parseFloat(style.height)) || el.offsetHeight : el.offsetHeight;
    const natural = (modal ? Math.max(el.scrollHeight, measuredHeight) : measuredHeight) || 1;
    const box = el.parentElement;
    const css = box && getComputedStyle(box);
    const boxHeight = (lobby && Math.floor(box.getBoundingClientRect().height)) || box?.clientHeight || window.innerHeight;
    let avail = boxHeight - (css ? parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) : 24);
    if (lobby) {
      avail -= LOBBY_FIT_BUFFER;
      observe(box);
      box.querySelectorAll(':scope > .feed.lifted, :scope > .screen-foot > .home-report').forEach((item) => {
        observe(item);
        const height = item.getBoundingClientRect().height || item.offsetHeight;
        if (!height) return;
        const { marginTop, marginBottom } = getComputedStyle(item);
        avail -= height + (parseFloat(marginTop) || 0) + (parseFloat(marginBottom) || 0);
      });
    }
    const next = Math.max(MIN_ZOOM, Math.min(1, avail / natural));
    if (next === 1) return clear(el);
    if (Math.abs(next - zoom) > 0.01 || (lobby && next < zoom)) el.style.zoom = String(next);
    el.style.width = el.dataset.fitW;
    if (modal) el.style.maxHeight = `${avail / next}px`;
  };
  const seen = new WeakSet();
  const ro = new ResizeObserver(() => queue(false));
  const observe = (el) => {
    if (seen.has(el)) return;
    seen.add(el);
    ro.observe(el);
  };
  let queued = false;
  let reset = false;
  const scan = () => {
    const fresh = reset;
    queued = false;
    reset = false;
    document.querySelectorAll(PANELS).forEach((el) => {
      if (el.hasAttribute('data-fit-self')) return;
      observe(el);
      fit(el, fresh);
    });
  };
  function queue(again) {
    reset = reset || again;
    if (!queued) {
      queued = true;
      requestAnimationFrame(scan);
    }
  }
  new MutationObserver(() => queue(false)).observe(document.body, { childList: true, subtree: true });
  mq.addEventListener?.('change', () => queue(true));
  lobbyMq.addEventListener?.('change', () => queue(true));
  window.addEventListener('resize', () => queue(true));
  queue(false);
}
