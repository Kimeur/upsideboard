// Upsideboard dashboard: a short guided tour of the page.
// window.ubTour.start() lights up one part of the page at a time, with a note beside it that points at it; Back, Next,
// the dots, the arrow keys and Esc move through it. window.ubTour.auto() starts it once per browser, the first time the
// figures are on screen. It reads nothing from the server, so it also works while the first sync is still running.
(() => {
  'use strict';
  // sel: the part to light up (none: the note sits in the middle). opt: skipped when that part is not on screen.
  const STEPS = [
    { title: 'Welcome to your board', text: 'All your apps on one page: what needs action first, then the figures behind it. One minute to see where things are.' },
    { sel: '#todo', opt: true, title: 'To do', text: 'What needs action, across all your apps, at the top of the page.' },
    { sel: '#funnel', opt: true, title: 'From impression to payment', text: 'Each step of the funnel for the period, so you see where people drop off.' },
    { sel: '.tabs a[data-view="overview"]', title: 'Overview', text: 'This page: what needs action, then the main figures for the period, each compared with the period before.' },
    { sel: '.tabs a[data-view="live"]', title: 'Live', text: 'Purchases and trials as they happen. It needs the RevenueCat webhook, added on the Connections page.' },
    { sel: '.tabs a[data-view="opportunities"]', title: 'Opportunities', text: 'For each app, what would bring the most downloads or revenue, in order, with the figure that shows it and the next step.' },
    { sel: '.tabs a[data-view="acquisition"]', title: 'Analyze', text: 'Acquisition, App Store page, engagement, retention, quality, monetization and countries: one view each.' },
    { sel: '.tabs a[data-view="keywords"]', title: 'Keywords', text: 'The search terms around your apps and where you rank for them.' },
    { sel: '#f-app-btn', title: 'One app or all', text: 'Every view shows all your apps together. Pick one here to see only its figures.' },
    { sel: '#f-range-btn', title: 'The period', text: 'Last 30 days by default. Each figure is compared with the same length of time just before.' },
    { sel: '.side-links a[href="/connections"]', title: 'Connections', text: 'Your App Store Connect, Google Play and RevenueCat keys, and when each last synced.' },
    { sel: '[data-tour="side"]', title: 'That is it', text: 'Open this tour again from here any time.' },
  ];

  let steps = STEPS, i = 0, root = null, hole = null, box = null, back = null, next = null, dots = null, bar = null, from = null;
  const $ = (s) => document.querySelector(s);
  // On screen sideways too: on a phone the menu is folded away off the left edge, still laid out.
  const shown = (n) => { if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth; };
  const KEY = 'ub.tourDone';
  // The public demo keeps its own memory (window.__ub.storage), apart from a signed-in dashboard on the same site.
  const store = () => window.__ub?.storage || window.localStorage;
  const done = () => { try { return store().getItem(KEY) === '1'; } catch { return true; } };
  const mark = () => { try { store().setItem(KEY, '1'); } catch {} };

  function place() {
    const s = steps[i], t = s.sel ? $(s.sel) : null;
    box.querySelector('.tour-t').textContent = s.title;
    box.querySelector('.tour-p').textContent = s.text;
    box.querySelector('.tour-n').textContent = `${i + 1} of ${steps.length}`;
    bar.style.transform = `scaleX(${(i + 1) / steps.length})`;
    [...dots.children].forEach((d, k) => { d.setAttribute('aria-current', k === i ? 'step' : 'false'); });
    back.hidden = i === 0;
    next.textContent = i === steps.length - 1 ? 'Done' : i === 0 ? 'Show me' : 'Next';
    // No part to point at (the welcome note, or the menu folded away on a phone): the note sits in the middle.
    if (!shown(t)) {
      hole.classList.add('off');
      box.classList.add('mid');
      box.removeAttribute('data-side');
      box.style.left = box.style.top = '';
      return;
    }
    t.scrollIntoView({ block: 'nearest' });
    const r = t.getBoundingClientRect(), pad = 4;
    hole.classList.remove('off');
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    box.classList.remove('mid');
    const bw = box.offsetWidth, bh = box.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 14;
    // Beside the part when there is room on its right, else below it, else above it; always inside the window.
    let side = 'right', x = r.right + pad + gap, y = r.top + r.height / 2 - 28;
    if (x + bw > vw - 8) {
      side = r.bottom + pad + gap + bh <= vh - 8 ? 'bottom' : 'top';
      x = r.left + r.width / 2 - bw / 2;
      y = side === 'bottom' ? r.bottom + pad + gap : r.top - pad - gap - bh;
    }
    x = Math.max(8, Math.min(x, vw - bw - 8));
    y = Math.max(8, Math.min(y, vh - bh - 8));
    box.dataset.side = side;
    // The arrow points at the middle of the part, wherever the note had to move to stay on screen.
    box.style.setProperty('--arrow', side === 'right' ? `${Math.max(16, Math.min(r.top + r.height / 2 - y, bh - 16))}px` : `${Math.max(16, Math.min(r.left + r.width / 2 - x, bw - 16))}px`);
    box.style.left = `${x}px`;
    box.style.top = `${y}px`;
  }

  function to(k) {
    if (k >= steps.length) return stop();
    i = Math.max(0, k);
    box.classList.remove('swap');
    void box.offsetWidth; // restart the text fade
    box.classList.add('swap');
    place();
    next.focus();
  }

  function stop() {
    if (!root) return;
    root.remove();
    root = null;
    removeEventListener('resize', place);
    removeEventListener('scroll', place, true);
    document.removeEventListener('keydown', key, true);
    mark();
    (from?.isConnected ? from : null)?.focus?.();
  }

  function key(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); stop(); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); to(i + 1); }
    else if (ev.key === 'ArrowLeft' && i > 0) { ev.preventDefault(); to(i - 1); }
    else if (ev.key === 'Tab') {
      // Focus stays inside the note while the tour is open.
      const f = [...box.querySelectorAll('.tour-x, .tour-back:not([hidden]), .tour-next')];
      const k = f.indexOf(document.activeElement);
      ev.preventDefault();
      f[(k + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  }

  function start() {
    if (root) return;
    // Parts that only some pages show (the overview panels) are left out when they are not there.
    // A step whose part is not in the page at all (the demo has no Connections link) is left out too.
    steps = STEPS.filter((s) => !s.sel || (s.opt ? shown($(s.sel)) : $(s.sel)));
    from = document.activeElement;
    i = 0;
    mark(); // once started, it never starts by itself again, even if the page is closed halfway
    root = document.createElement('div');
    root.className = 'tour';
    root.innerHTML = `<div class="tour-hole off" aria-hidden="true"></div>
      <div class="tour-box mid" role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-p">
        <div class="tour-bar" aria-hidden="true"><i></i></div>
        <div class="tour-top"><p class="tour-n"></p><button type="button" class="tour-x" aria-label="Close the tour">&times;</button></div>
        <p class="tour-t" id="tour-t"></p><p class="tour-p" id="tour-p"></p>
        <div class="tour-acts"><div class="tour-dots"></div><span></span>
          <button type="button" class="btn tour-back">Back</button><button type="button" class="btn primary tour-next">Next</button></div>
      </div>`;
    document.body.append(root);
    hole = root.querySelector('.tour-hole');
    box = root.querySelector('.tour-box');
    back = root.querySelector('.tour-back');
    next = root.querySelector('.tour-next');
    bar = root.querySelector('.tour-bar i');
    dots = root.querySelector('.tour-dots');
    steps.forEach((s, k) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.tabIndex = -1; // the arrow keys and Back/Next cover them for the keyboard
      d.setAttribute('aria-label', `Step ${k + 1}: ${s.title}`);
      d.addEventListener('click', () => to(k));
      dots.append(d);
    });
    next.addEventListener('click', () => to(i + 1));
    back.addEventListener('click', () => to(i - 1));
    root.querySelector('.tour-x').addEventListener('click', stop);
    document.addEventListener('keydown', key, true);
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    place();
    next.focus();
  }

  // The first time the figures are on screen in this browser, unless another note (the first-sync popup) is open.
  function auto() {
    if (done() || root) return;
    setTimeout(() => { if (!done() && !root && !document.querySelector('dialog[open]')) start(); }, 900);
  }

  window.ubTour = { start, auto, done };
})();
