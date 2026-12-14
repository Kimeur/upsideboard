// Light or dark theme, for the whole site and the app. Loaded in <head> before anything paints, so a page never
// flashes the other theme. The person's choice is kept in this browser; without one, the system setting decides.
// Any element with [data-theme-toggle] switches it (the glass toggle in the header and on the dashboard).
(() => {
  'use strict';
  const KEY = 'ub.theme';
  const root = document.documentElement;
  const sys = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const saved = () => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null; } catch { return null; } };
  const current = () => (root.dataset.theme === 'dark' ? 'dark' : 'light');

  function sync() {
    const dark = current() === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
      b.setAttribute('aria-pressed', String(dark));
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0E0F12' : '#FFFFFF');
  }

  function apply(t) {
    root.dataset.theme = t;
    root.style.colorScheme = t;
    if (document.readyState !== 'loading') sync();
  }

  apply(saved() || (sys && sys.matches ? 'dark' : 'light'));
  sys?.addEventListener?.('change', (e) => { if (!saved()) apply(e.matches ? 'dark' : 'light'); });
  // Another tab of the site changed it.
  addEventListener('storage', (e) => { if (e.key === KEY) apply(saved() || (sys && sys.matches ? 'dark' : 'light')); });
  document.addEventListener('DOMContentLoaded', sync);
  // The React pages render their toggle after this script: state it once they are up.
  addEventListener('load', sync);
  // The dashboard injects its markup later still: state any switch that shows up unstated.
  new MutationObserver(() => { if (document.querySelector('[data-theme-toggle]:not([aria-pressed])')) sync(); })
    .observe(root, { childList: true, subtree: true });

  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-theme-toggle]') : null;
    if (!b) return;
    const next = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch {}
    // The knob's eclipse in the middle of its slide (CSS), restarted on each click.
    b.classList.remove('tt-go');
    void b.offsetWidth;
    b.classList.add('tt-go');
    clearTimeout(b._ttGo);
    b._ttGo = setTimeout(() => b.classList.remove('tt-go'), 800);
    apply(next);
  });

  // 'system' forgets the choice, so the system setting decides again.
  window.ubTheme = {
    get: current,
    choice: () => saved() || 'system',
    set: (t) => {
      if (t === 'light' || t === 'dark') { try { localStorage.setItem(KEY, t); } catch {} apply(t); }
      else if (t === 'system') { try { localStorage.removeItem(KEY); } catch {} apply(sys && sys.matches ? 'dark' : 'light'); }
    },
  };

  // Appearance (dashboard Settings): accent colour and font, as attributes on <html> that dashboard-ui/app.css reads.
  // Set here, before paint, so the dashboard never flashes the default look.
  const PREFS = 'ub.prefs';
  function prefs() {
    let p = {};
    try { p = JSON.parse(localStorage.getItem(PREFS) || '{}') || {}; } catch {}
    if (p.accent && p.accent !== 'orange') root.dataset.accent = p.accent; else delete root.dataset.accent;
    if (p.font && p.font !== 'jakarta') root.dataset.font = p.font; else delete root.dataset.font;
  }
  prefs();
  addEventListener('ub:prefs', prefs);
  addEventListener('storage', (e) => { if (e.key === PREFS) prefs(); });
})();
