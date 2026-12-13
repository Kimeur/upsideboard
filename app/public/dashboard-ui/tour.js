// Upsideboard dashboard: a short guided tour of the menu and the pickers.
// window.ubTour.start() lights up one part of the page at a time, with a note beside it; Back, Next and Esc move
// through it. It reads nothing from the server, so it works while the first sync is still running.
(() => {
  'use strict';
  const STEPS = [
    { sel: '.tabs a[data-view="overview"]', title: 'Overview', text: 'What needs action across all your apps, then the main figures for the period, each compared with the period before.' },
    { sel: '.tabs a[data-view="live"]', title: 'Live', text: 'Purchases and trials as they happen. It needs the RevenueCat webhook, added on the Connections page.' },
    { sel: '.tabs a[data-view="opportunities"]', title: 'Opportunities', text: 'For each app, what would bring the most downloads or revenue, in order, with the figure that shows it and the next step.' },
    { sel: '.tabs a[data-view="acquisition"]', title: 'Acquisition', text: 'Where people find your apps, and which sources turn into downloads.' },
    { sel: '.tabs a[data-view="store"]', title: 'App Store page and events', text: 'Your default and custom product pages: who sees them and who downloads.' },
    { sel: '.tabs a[data-view="revenue"]', title: 'Monetization', text: 'Proceeds per day, your share after Apple, in euros.' },
    { sel: '.tabs a[data-view="keywords"]', title: 'Keywords', text: 'The search terms around your apps and where you rank for them.' },
    { sel: '#f-app-btn', title: 'One app or all', text: 'Every view shows all your apps together. Pick one here to see only its figures.' },
    { sel: '#f-range-btn', title: 'The period', text: 'Last 30 days by default. Each figure is compared with the same length of time just before.' },
  ];

  let i = 0, root = null, hole = null, box = null, back = null, next = null, from = null;
  const $ = (s) => document.querySelector(s);
  const shown = (n) => { if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

  function place() {
    const s = STEPS[i], t = $(s.sel);
    box.querySelector('.tour-n').textContent = `${i + 1} of ${STEPS.length}`;
    box.querySelector('.tour-t').textContent = s.title;
    box.querySelector('.tour-p').textContent = s.text;
    back.hidden = i === 0;
    next.textContent = i === STEPS.length - 1 ? 'Done' : 'Next';
    // A part that is off screen (the menu folded away on a phone) gets the note in the middle, without a highlight.
    if (!shown(t)) { hole.hidden = true; box.classList.add('mid'); box.style.left = box.style.top = ''; return; }
    t.scrollIntoView({ block: 'nearest' });
    const r = t.getBoundingClientRect(), pad = 4;
    hole.hidden = false;
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    box.classList.remove('mid');
    const bw = box.offsetWidth, bh = box.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 12;
    // Beside the menu items, below the pickers; always inside the window.
    let x = r.right + gap, y = r.top;
    if (x + bw > vw - 8) { x = r.right - bw; y = r.bottom + gap; }
    x = Math.max(8, Math.min(x, vw - bw - 8));
    y = Math.max(8, Math.min(y, vh - bh - 8));
    box.style.left = `${x}px`;
    box.style.top = `${y}px`;
  }

  function go(d) {
    i += d;
    if (i >= STEPS.length) return stop();
    i = Math.max(0, i);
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
    try { localStorage.setItem('ub.tourDone', '1'); } catch {}
    (from?.isConnected ? from : document.querySelector('#no-data .btn'))?.focus?.();
  }

  function key(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); stop(); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); go(1); }
    else if (ev.key === 'ArrowLeft' && i > 0) { ev.preventDefault(); go(-1); }
    else if (ev.key === 'Tab') {
      // Focus stays on the note's buttons while the tour is open.
      const f = [...box.querySelectorAll('button:not([hidden])')];
      const k = f.indexOf(document.activeElement);
      ev.preventDefault();
      f[(k + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  }

  function start() {
    if (root) return;
    from = document.activeElement;
    i = 0;
    root = document.createElement('div');
    root.className = 'tour';
    root.innerHTML = `<div class="tour-hole" aria-hidden="true"></div>
      <div class="tour-box" role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-p">
        <p class="tour-n"></p><p class="tour-t" id="tour-t"></p><p class="tour-p" id="tour-p"></p>
        <div class="tour-acts"><button type="button" class="tour-skip">Skip</button><span></span>
          <button type="button" class="btn tour-back">Back</button><button type="button" class="btn primary tour-next">Next</button></div>
      </div>`;
    document.body.append(root);
    hole = root.querySelector('.tour-hole');
    box = root.querySelector('.tour-box');
    back = root.querySelector('.tour-back');
    next = root.querySelector('.tour-next');
    next.addEventListener('click', () => go(1));
    back.addEventListener('click', () => go(-1));
    root.querySelector('.tour-skip').addEventListener('click', stop);
    document.addEventListener('keydown', key, true);
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    place();
    next.focus();
  }

  window.ubTour = { start, done: () => { try { return localStorage.getItem('ub.tourDone') === '1'; } catch { return false; } } };
})();
