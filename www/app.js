/* LeafCheck front end - no build step, no dependencies. */
(() => {
  'use strict';

  const API_BASE = (window.LEAFCHECK_API || '').replace(/\/$/, '');
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  const STATUS = {
    healthy:   { label: 'Looking healthy', short: 'Healthy',         icon: 'check' },
    attention: { label: 'Needs attention', short: 'Needs attention', icon: 'alert' },
    urgent:    { label: 'Act soon',        short: 'Act soon',        icon: 'alert' },
    uncertain: { label: 'Not sure',        short: 'Not sure',        icon: 'help'  },
  };

  /* ------------------------------------------------------------------ storage
     Scans live on the phone (IndexedDB). Falls back to memory if unavailable. */
  const store = (() => {
    const mem = new Map();
    let dbp = null;
    const open = () => {
      if (!dbp) {
        dbp = new Promise((resolve, reject) => {
          if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
          const req = indexedDB.open('leafcheck', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('scans', { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        }).catch(() => null);
      }
      return dbp;
    };
    const run = async (mode, fn) => {
      const db = await open();
      if (!db) return null;
      return new Promise((resolve, reject) => {
        const t = db.transaction('scans', mode);
        const req = fn(t.objectStore('scans'));
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => reject(t.error);
      });
    };
    return {
      async all() {
        const rows = await run('readonly', s => s.getAll());
        return (rows || [...mem.values()]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
      async put(scan) { if ((await run('readwrite', s => s.put(scan))) === null) mem.set(scan.id, scan); },
      async del(id) { mem.delete(id); await run('readwrite', s => s.delete(id)); },
      async clear() { mem.clear(); await run('readwrite', s => s.clear()); },
    };
  })();

  /* ------------------------------------------------------------------ elements */
  const app = $('#app'), pager = $('#pager'), topbar = $('#topbar');
  const sheet = $('#sheet'), sheetBody = $('#sheet-body'), backdrop = $('#backdrop');
  const fileCamera = $('#file-camera'), fileGallery = $('#file-gallery');
  let scans = [];
  let filter = 'all';
  let current = 0;

  /* ------------------------------------------------------------------ toast */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ------------------------------------------------------------------ pager (swipe) */
  const LABELS = ['Home', 'History'];
  function syncDock() {
    $$('.dock-btn').forEach(b => {
      const on = Number(b.dataset.go) === current;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('#page-label').textContent = LABELS[current];
    topbar.classList.remove('hide');
  }
  function goTo(i) {
    pager.scrollTo({ left: i * pager.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  let pagerRaf = 0;
  pager.addEventListener('scroll', () => {
    if (pagerRaf) return;
    pagerRaf = requestAnimationFrame(() => {
      pagerRaf = 0;
      const p = pager.scrollLeft / Math.max(1, pager.clientWidth);
      app.style.setProperty('--p', Math.min(1, Math.max(0, p)).toFixed(3));
      const i = Math.round(p);
      if (i !== current) { current = i; syncDock(); }
    });
  }, { passive: true });
  $$('.dock-btn').forEach(b => b.addEventListener('click', () => goTo(Number(b.dataset.go))));
  $('#see-all').addEventListener('click', () => goTo(1));
  document.addEventListener('keydown', e => {
    if (sheet.classList.contains('open')) { if (e.key === 'Escape') closeSheet(); return; }
    if (e.key === 'ArrowRight') goTo(1);
    if (e.key === 'ArrowLeft') goTo(0);
  });

  /* top bar hides on scroll down, returns on scroll up; hero parallax */
  $$('.scroll').forEach(el => {
    let last = 0;
    el.addEventListener('scroll', () => {
      const y = el.scrollTop;
      topbar.classList.toggle('raised', y > 8);
      if (y > last + 6 && y > 90) topbar.classList.add('hide');
      else if (y < last - 6 || y < 40) topbar.classList.remove('hide');
      if (el.id === 'scroll-home') el.style.setProperty('--sy', y);
      last = y;
    }, { passive: true });
  });

  /* reveal on scroll */
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => entries.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' })
    : null;
  function observeReveals(root = document) {
    $$('.reveal:not(.in)', root).forEach(el => io ? io.observe(el) : el.classList.add('in'));
  }

  /* ------------------------------------------------------------------ formatting */
  function when(iso) {
    const d = new Date(iso), now = new Date();
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return 'Today, ' + time;
    if (d.toDateString() === new Date(now - 864e5).toDateString()) return 'Yesterday, ' + time;
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + time;
  }
  const pct = c => Math.round((c || 0) * 100);

  /* ------------------------------------------------------------------ home + history views */
  const itemHTML = (s, i) => `
    <button class="item reveal" data-id="${esc(s.id)}" type="button" style="--d:${Math.min(i, 8) * 60}ms">
      <img src="${esc(s.thumb)}" alt="" loading="lazy">
      <span class="meta">
        <span class="t">${esc(s.headline)}</span>
        <span class="status ${esc(s.status)}">${icon((STATUS[s.status] || STATUS.uncertain).icon)}${(STATUS[s.status] || STATUS.uncertain).short}</span>
        <span class="s">${esc(when(s.createdAt))} · ${pct(s.confidence)}%${s.demo ? ' · demo' : ''}</span>
      </span>
    </button>`;

  function render() {
    // stats
    $('#stat-total').textContent = scans.length;
    $('#stat-healthy').textContent = scans.filter(s => s.status === 'healthy').length;

    // recent (home)
    const recent = scans.slice(0, 3);
    $('#recent-list').innerHTML = recent.map(itemHTML).join('');
    $('#recent-empty').hidden = recent.length > 0;
    $('#see-all').hidden = scans.length === 0;

    // history
    const shown = scans.filter(s =>
      filter === 'all' ? true :
      filter === 'healthy' ? s.status === 'healthy' :
      s.status === 'attention' || s.status === 'urgent');
    $('#history-list').innerHTML = shown.map(itemHTML).join('');
    const none = scans.length === 0;
    $('#history-empty').hidden = !none;
    $('#clear-history').hidden = none;
    $('.chips').hidden = none;
    if (!none && shown.length === 0) {
      $('#history-list').innerHTML = '<p class="muted" style="text-align:center;padding:24px">Nothing matches this filter yet.</p>';
    }
    observeReveals();
  }

  $('.chips').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    filter = b.dataset.filter;
    $$('.chip').forEach(c => { const on = c === b; c.classList.toggle('active', on); c.setAttribute('aria-pressed', on); });
    render();
  });
  document.addEventListener('click', e => {
    const it = e.target.closest('.item[data-id]');
    if (it) { const s = scans.find(x => x.id === it.dataset.id); if (s) { openSheet(); renderReport(s, { fromHistory: true }); } }
  });

  let clearArmed = false, clearTimer;
  $('#clear-history').addEventListener('click', async () => {
    const label = $('#clear-history span');
    if (!clearArmed) {
      clearArmed = true; label.textContent = 'Tap again to delete everything';
      clearTimer = setTimeout(() => { clearArmed = false; label.textContent = 'Clear history'; }, 3500);
      return;
    }
    clearTimeout(clearTimer); clearArmed = false; label.textContent = 'Clear history';
    await store.clear(); scans = []; render(); toast('History cleared');
  });

  /* ------------------------------------------------------------------ sheet */
  let lastFocus = null, previewUrl = null, stepsTimer = null, abortCtl = null;
  const inertTargets = () => [pager, $('.dock'), topbar];

  function openSheet() {
    lastFocus = document.activeElement;
    sheet.classList.add('open'); backdrop.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
    inertTargets().forEach(el => { el.inert = true; });
    sheet.style.transform = '';
    sheet.focus({ preventScroll: true });
  }
  function closeSheet() {
    if (abortCtl) abortCtl.abort();
    stopSteps();
    sheet.classList.remove('open'); backdrop.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
    inertTargets().forEach(el => { el.inert = false; });
    if (previewUrl) { const u = previewUrl; previewUrl = null; setTimeout(() => URL.revokeObjectURL(u), 600); }
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  $('#sheet-close').addEventListener('click', closeSheet);
  backdrop.addEventListener('click', closeSheet);

  // drag the handle down to dismiss
  (() => {
    const grab = $('#grab'); let y0 = null, dy = 0;
    grab.addEventListener('pointerdown', e => { y0 = e.clientY; dy = 0; sheet.classList.add('dragging'); grab.setPointerCapture(e.pointerId); });
    grab.addEventListener('pointermove', e => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; });
    const end = () => { if (y0 === null) return; y0 = null; sheet.classList.remove('dragging'); sheet.style.transform = ''; if (dy > 120) closeSheet(); };
    grab.addEventListener('pointerup', end); grab.addEventListener('pointercancel', end);
  })();

  function stopSteps() { if (stepsTimer) { clearInterval(stepsTimer); stepsTimer = null; } }

  function renderAnalyzing(url) {
    stopSteps();
    sheetBody.innerHTML = `
      <div class="analyzing">
        <div class="scan">${url ? `<img src="${esc(url)}" alt="Your leaf photo">` : ''}<i class="scanline"></i><i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i></div>
        <h2 id="sheet-title">Checking your leaf…</h2>
        <p class="steps" id="steps" aria-live="polite">Looking at colour and texture</p>
        <button class="btn btn-soft" id="cancel-scan" type="button">Cancel</button>
      </div>`;
    const msgs = ['Looking at colour and texture', 'Searching for spots and mould', 'Comparing with known plant problems', 'Writing your report'];
    let i = 0;
    stepsTimer = setInterval(() => {
      i = Math.min(i + 1, msgs.length - 1);
      const el = $('#steps'); if (el) { el.textContent = msgs[i]; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; }
    }, 1500);
    $('#cancel-scan').addEventListener('click', closeSheet);
  }

  function renderError({ title, text, retry }) {
    stopSteps();
    sheetBody.innerHTML = `
      <div class="fail">
        <div class="art">${icon('alert')}</div>
        <h2 id="sheet-title">${esc(title)}</h2>
        <p>${esc(text)}</p>
        <div class="sheet-actions" style="width:100%;margin-top:8px">
          ${retry ? '<button class="btn btn-primary" id="retry" type="button">Try again</button>' : ''}
          <button class="btn btn-soft" id="fail-close" type="button">Close</button>
        </div>
      </div>`;
    $('#fail-close').addEventListener('click', closeSheet);
    if (retry) $('#retry').addEventListener('click', retry);
  }

  function renderReport(s, { fromHistory = false } = {}) {
    stopSteps();
    const st = STATUS[s.status] || STATUS.uncertain;
    const c = pct(s.confidence);
    let i = 0; const idx = () => `style="--i:${i++}"`;
    const alts = (s.alternatives || []).filter(a => a && a.condition);
    sheetBody.innerHTML = `
      <div class="report">
        ${s.demo ? `<div class="ribbon" role="note" ${idx()}>${icon('flask')}Demo result — sample data, not a real diagnosis</div>` : ''}
        <div class="photo" ${idx()}><img src="${esc(s.thumb)}" alt="The leaf you checked"><span class="badge ${esc(s.status)}">${icon(st.icon)}${st.label}</span></div>
        <h2 id="sheet-title" ${idx()}>${esc(s.headline)}</h2>
        <p class="when" ${idx()}>${esc(when(s.createdAt))}</p>
        <div ${idx()}>
          <div class="meter-row"><span>${s.status === 'uncertain' ? 'Best guess' : 'Confidence'}</span><span>${c}%</span></div>
          <div class="meter" role="progressbar" aria-label="Confidence" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c}"><span style="width:${c}%"></span></div>
        </div>
        <section class="card" ${idx()}><h3>What we see</h3><p>${esc(s.summary)}</p></section>
        ${(s.actions || []).length ? `<section class="card" ${idx()}><h3>${s.status === 'uncertain' ? 'Try this' : s.status === 'healthy' ? 'Keep it up' : 'What to do now'}</h3><ol class="num-list">${s.actions.map(a => `<li><span>${esc(a)}</span></li>`).join('')}</ol></section>` : ''}
        ${(s.prevention || []).length ? `<section class="card" ${idx()}><h3>Stop it coming back</h3><ul class="check-list">${s.prevention.map(a => `<li>${icon('check')}<span>${esc(a)}</span></li>`).join('')}</ul></section>` : ''}
        ${alts.length ? `<section class="card" ${idx()}><h3>${s.status === 'uncertain' ? 'Possible matches' : 'Other possibilities'}</h3>${alts.map(a => `<div class="alt-row"><span>${esc(a.plant)} · ${esc(a.condition)}</span><b>${pct(a.confidence)}%</b></div>`).join('')}</section>` : ''}
        <p class="disclaimer" ${idx()}>${esc(s.disclaimer || '')}</p>
        <div class="sheet-actions" ${idx()}>
          ${fromHistory
            ? '<button class="btn btn-danger-soft" id="del-scan" type="button">' + icon('trash') + 'Delete</button><button class="btn btn-primary" id="rep-close" type="button">Close</button>'
            : '<button class="btn btn-primary" id="scan-again" type="button">' + icon('camera') + 'Scan another leaf</button><button class="btn btn-soft" id="rep-close" type="button">Done</button>'}
        </div>
      </div>`;
    sheetBody.scrollTop = 0;
    $('#rep-close').addEventListener('click', closeSheet);
    const again = $('#scan-again'); if (again) again.addEventListener('click', () => { closeSheet(); setTimeout(() => fileCamera.click(), 350); });
    const del = $('#del-scan'); if (del) del.addEventListener('click', async () => {
      await store.del(s.id); scans = scans.filter(x => x.id !== s.id); render(); closeSheet(); toast('Scan deleted');
    });
  }

  /* ------------------------------------------------------------------ photo handling */
  function dims(src) { return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height }; }
  function loadImg(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
      img.src = url;
    });
  }
  function draw(src, maxSide, type, quality) {
    const { w, h } = dims(src), k = Math.min(1, maxSide / Math.max(w, h));
    const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    return cv;
  }
  async function prepareImage(file) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (_) { src = await loadImg(file); }
    const big = draw(src, 1024);
    const blob = await new Promise((res, rej) => big.toBlob(b => b ? res(b) : rej(new Error('encode failed')), 'image/jpeg', 0.86));
    const thumb = draw(src, 600).toDataURL('image/jpeg', 0.72);
    if (src.close) src.close();
    return { blob, thumb, url: URL.createObjectURL(blob) };
  }

  async function analyze(blob) {
    return window.LeafEngine.analyze(blob);   // runs on the phone, no server
  }

  function explain(err) {
    if (err.name === 'AbortError') return { title: 'That took too long', text: 'The check timed out. Please try again.' };
    if (err.code === 'model_not_installed') return { title: 'Plant model not set up yet', text: err.message };
    if (err.code === 'too_large' || err.status === 413) return { title: 'Photo is too large', text: 'Try a smaller photo (under 8 MB).' };
    if (err.code === 'unsupported_type' || err.status === 415) return { title: 'Unsupported photo', text: 'Please use a JPEG, PNG or WebP photo.' };
        return { title: 'Something went wrong', text: err.message || 'We could not check that photo. Please try again.' };
  }

  async function run(prepared) {
    renderAnalyzing(prepared.url);
    abortCtl = new AbortController();
    const timer = setTimeout(() => abortCtl.abort(), 40000);
    try {
      const [report] = await Promise.all([analyze(prepared.blob), sleep(1400)]);
      const scan = { ...report, thumb: prepared.thumb };
      await store.put(scan);
      scans = [scan, ...scans.filter(s => s.id !== scan.id)];
      render();
      renderReport(scan);
    } catch (err) {
      if (!sheet.classList.contains('open')) return;           // user cancelled
      renderError({ ...explain(err), retry: () => run(prepared) });
    } finally { clearTimeout(timer); abortCtl = null; }
  }

  async function handleFile(file) {
    if (!file) return;
    openSheet(); renderAnalyzing(null);
    let prepared;
    try { prepared = await prepareImage(file); }
    catch (_) { return renderError({ title: "Couldn't read that photo", text: 'Try taking the photo again, or choose a JPEG or PNG.' }); }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = prepared.url;
    run(prepared);
  }

  function pick(input) { input.value = ''; input.click(); }
  $('#fab').addEventListener('click', () => pick(fileCamera));
  $('#hero-scan').addEventListener('click', () => pick(fileCamera));
  $('#empty-scan').addEventListener('click', () => pick(fileCamera));
  $('#hero-upload').addEventListener('click', () => pick(fileGallery));
  fileCamera.addEventListener('change', () => handleFile(fileCamera.files[0]));
  fileGallery.addEventListener('change', () => handleFile(fileGallery.files[0]));

  /* ------------------------------------------------------------------ boot */
  const h = new Date().getHours();
  $('#greeting').textContent = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  observeReveals();
  store.all().then(rows => { scans = rows; render(); }).catch(() => render());

})();
