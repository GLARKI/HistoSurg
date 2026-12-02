/* HistoSurg demo. Concept mock-up: every read-out is scripted from hidden tissue maps (js/scenes.js).
   No classifier runs here. The finger or mouse stands in for the pCLE probe. */
(() => {
  'use strict';

  const SC = window.HS_SCENES, W = SC.w, H = SC.h;
  const COL = { healthy: '#2ED6BE', tumour: '#FF3DA8', necrosis: '#F5B028', uncertain: '#F5B028' };
  const DARK = { healthy: '#15766A', tumour: '#8F1F5C', necrosis: '#86600F', uncertain: '#86600F' };
  const LABEL = { healthy: 'HEALTHY', tumour: 'TUMOUR', necrosis: 'NECROSIS', uncertain: 'UNCERTAIN' };
  const NICE = { healthy: 'Healthy', tumour: 'Tumour', necrosis: 'Necrosis', uncertain: 'Re-check' };
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const FOCUS_UM = 40;            // "in focus" up to this probe-tissue distance
  const CONTACT_UM = 12;          // resting distance with the probe on the tissue
  const NAIVE_FAILS_UM = 55;      // the contact-only classifier breaks down beyond this
  const PIN_GAP = 64;             // minimum distance between pins (scene px)
  const CONFIRM_R = 110;          // a pin confirms the resection line within this radius (scene px)

  const $ = (s) => document.querySelector(s);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  // ------------------------------------------------------------------ hidden tissue maps
  const decode = (b64) => { const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
  const MAP = {
    biopsy: { tumour: decode(SC.biopsy.tumour), necrosis: decode(SC.biopsy.necrosis) },
    margin: { tumour: decode(SC.margin.tumour), visible: decode(SC.margin.visible) },
  };
  function sample(grid, x, y) {
    const gx = clamp(x / W * SC.gw - 0.5, 0, SC.gw - 1.001), gy = clamp(y / H * SC.gh - 0.5, 0, SC.gh - 1.001);
    const x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0, i = y0 * SC.gw + x0;
    return ((grid[i] * (1 - fx) + grid[i + 1] * fx) * (1 - fy) + (grid[i + SC.gw] * (1 - fx) + grid[i + SC.gw + 1] * fx) * fy) / 255;
  }
  function tissueAt(scene, x, y) {
    const m = MAP[scene];
    const pT = sample(m.tumour, x, y), pN = m.necrosis ? sample(m.necrosis, x, y) : 0, pH = Math.max(0, 1 - pT - pN);
    let cls = 'healthy', base = pH;
    if (pT >= pH && pT >= pN) { cls = 'tumour'; base = pT; } else if (pN > pH) { cls = 'necrosis'; base = pN; }
    return { cls, base, visible: m.visible ? sample(m.visible, x, y) : 0 };
  }
  const LINE = SC.margin.line.map((pl) => pl.map(([x, y]) => ({ x, y, ok: false })));
  const GLOW = SC.margin.glow.map((pl) => pl.map(([x, y]) => ({ x, y })));
  const BAND = SC.margin.band.map((pl) => pl.map(([x, y]) => ({ x, y, hide: false })));
  const LINE_N = LINE.reduce((n, pl) => n + pl.length, 0);

  // ------------------------------------------------------------------ elements + state
  const stage = $('#stage'), area = $('#stage-area'), hud = $('#hud'), fx = $('#fx'), ctx = fx.getContext('2d');
  const imgBase = $('#img-base'), imgFl = $('#img-fl'), pc = $('#pcle'), pctx = pc.getContext('2d');
  const S = {
    scene: 'biopsy', layout: '', s: 0.5, k: 1, kf: 1, cw: 640, ch: 486, dpr: 1,
    fl: false, wipe: 0, compare: false, enlarged: false, model: 'aware', lift: 0,
    probe: { on: false, hover: false, touch: false, virtual: false, x: W / 2, y: H / 2, pt: 0, speed: 0, d: 300, since: 0, demoLift: 0 },
    read: { state: 'idle', cls: null, conf: 0, d: 300, truth: null, reason: '', holdUntil: 0, held: false },
    dwell: 0, dwellKey: null,
    pins: { biopsy: [], margin: [] }, best: null, coverage: 0, marginDone: false,
    seen: {}, demo: null, pcSize: 120,
  };
  const P = S.probe, R = S.read;

  // ------------------------------------------------------------------ layout
  function layout() {
    const w = window.innerWidth, h = window.innerHeight;
    const mode = (w >= 740 && h >= 680) ? 'overlay' : (w / h > 1.2 ? 'side' : 'below');
    if (mode !== S.layout) {
      S.layout = mode; document.body.dataset.layout = mode;
      ({ overlay: stage, below: $('#slot-below'), side: $('#slot-side') })[mode].appendChild(hud);
    }
    let aw, ah;
    if (mode === 'below') {
      aw = $('.main').clientWidth - 20;
      const fit = h - $('.top').offsetHeight - hud.offsetHeight - $('.panel-col').offsetHeight - 36;
      ah = Math.max(fit, Math.min(aw * H / W, h * 0.42));        // on short screens the controls scroll instead of the view shrinking
    } else { stage.style.width = stage.style.height = '10px'; aw = area.clientWidth; ah = area.clientHeight; }
    const sc = Math.min(aw / W, ah / H);
    S.cw = Math.max(120, Math.floor(W * sc)); S.ch = Math.round(S.cw * H / W);
    stage.style.width = S.cw + 'px'; stage.style.height = S.ch + 'px';
    S.s = S.cw / W; S.k = clamp(S.cw / 900, 0.62, 1.2); S.kf = clamp(S.cw / 900, 0.86, 1.15);
    S.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    fx.width = Math.round(S.cw * S.dpr); fx.height = Math.round(S.ch * S.dpr);
    if (mode === 'overlay') document.body.style.setProperty('--pc', (S.enlarged ? clamp(S.cw * 0.27, 190, 260) : clamp(S.cw * 0.128, 88, 124)).toFixed(0) + 'px'); else document.body.style.removeProperty('--pc');
    S.pcSize = parseFloat(getComputedStyle(pc.parentElement).width) || 120;
  }
  let layoutTimer = 0;
  const relayout = () => { layout(); clearTimeout(layoutTimer); layoutTimer = setTimeout(layout, 360); };
  window.addEventListener('resize', relayout);
  window.addEventListener('orientationchange', relayout);

  // ------------------------------------------------------------------ small UI helpers
  const cache = new Map();
  function set(el, prop, v) { const k = el.id + prop; if (cache.get(k) === v) return; cache.set(k, v); if (prop === 'html') el.innerHTML = v; else if (prop === 'class') el.className = v; else el.textContent = v; }
  let toastTimer = 0;
  function toast(text, kind = '', ms = 3200) {
    const el = $('#toast'); el.textContent = text; el.dataset.kind = kind; el.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), ms);
  }
  const once = (key, text, kind) => { if (S.seen[key]) return; S.seen[key] = 1; toast(text, kind); };
  let popTimer = 0;
  function pop(text) {
    $('#voice-text').textContent = '“' + text + '”'; const el = $('#voice-pop'); el.classList.add('on');
    clearTimeout(popTimer); popTimer = setTimeout(() => el.classList.remove('on'), 1500);
  }
  const buzz = (ms) => { try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(ms); } catch (e) { /* not available */ } };
  const hideHint = () => $('#hint').classList.add('gone');

  // ------------------------------------------------------------------ scenes, commands
  const TASK = {
    biopsy: '<b>Case 1 · Biopsy site.</b> The target comes from the planning scan. Probe it before you cut, and take the sample only where pCLE confirms viable tumour.',
    margin: '<b>Case 2 · Margin check.</b> 5-ALA glows in the bulk and fades at the edge. Trace the edge slowly with the probe until the resection line closes.',
  };
  let flTimer = 0;
  function setScene(name, quiet) {
    stopDemo();
    S.scene = name; document.body.dataset.case = name;
    imgBase.src = SC[name].img;
    if (name === 'margin') imgFl.src = SC.margin.fl;
    document.querySelectorAll('.cases button').forEach((b) => b.setAttribute('aria-selected', b.dataset.case === name));
    $('#task').innerHTML = TASK[name];
    P.on = false; P.d = 300; R.state = 'idle'; R.holdUntil = 0; R.held = false; S.dwell = 0;
    S.fl = false; S.wipe = 0; applyWipe(); clearTimeout(flTimer);
    if (name === 'margin' && !quiet) flTimer = setTimeout(() => { if (S.scene === 'margin' && !S.fl) { setFl(true); pop('Fluorescence view'); } }, 650);
    syncChips(); updateTally(); relayout();
  }
  function setFl(on) { S.fl = on; syncChips(); }
  function applyWipe() { imgFl.style.clipPath = `inset(0 ${(100 * (1 - ease(S.wipe))).toFixed(2)}% 0 0)`; }
  function syncChips() {
    $('#chip-fl').lastElementChild.textContent = S.fl ? '“White light”' : '“Fluorescence view”';
    $('#chip-fl').classList.toggle('active', S.fl);
    document.querySelectorAll('#light-switch button').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.light === 'fl') === S.fl));
    $('#chip-compare').lastElementChild.textContent = S.compare ? '“Hide comparison”' : '“Compare margins”';
    $('#chip-compare').classList.toggle('active', S.compare); document.body.classList.toggle('compare', S.compare);
    $('#chip-enlarge').lastElementChild.textContent = S.enlarged ? '“Shrink pCLE”' : '“Enlarge pCLE”';
    $('#chip-demo').classList.toggle('active', !!S.demo);
    $('#demo-label').textContent = S.demo ? 'Stop demo' : 'Auto demo';
    const tag = $('#mode-tag');
    tag.textContent = S.scene === 'biopsy' ? 'AUGMENTED MICROSCOPE VIEW' : (S.fl ? '5-ALA FLUORESCENCE · simulated' : 'WHITE LIGHT');
    tag.classList.toggle('fl', S.scene === 'margin' && S.fl);
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.model === S.model));
    set($('#hud-model'), 'text', S.model === 'aware' ? 'BLUR-AWARE' : 'CONTACT-ONLY');
    $('#hud-model').classList.toggle('naive', S.model === 'naive');
  }
  function clearPins() {
    S.pins[S.scene] = [];
    if (S.scene === 'biopsy') S.best = null;
    else { S.coverage = 0; S.marginDone = false; S.compare = false; syncChips(); LINE.forEach((pl) => pl.forEach((q) => { q.ok = false; })); BAND.forEach((pl) => pl.forEach((q) => { q.hide = false; })); }
    updateTally();
  }
  function setEnlarged(on) { S.enlarged = on; document.body.classList.toggle('enlarged', on); syncChips(); relayout(); }
  function setModel(m) {
    S.model = m; syncChips(); relayout();
    if (m === 'naive') once('naive', 'Contact-only: lift the probe over tumour and watch', 'amber');
  }
  function run(cmd) {
    if (cmd === 'fl') { if (S.scene !== 'margin') setScene('margin', true); setFl(!S.fl); pop(S.fl ? 'Fluorescence view' : 'White light'); }
    else if (cmd === 'compare') { if (S.scene !== 'margin') setScene('margin', true); S.compare = !S.compare; syncChips(); pop(S.compare ? 'Compare margins' : 'Hide comparison'); if (S.compare && !S.pins.margin.length) toast('The comparison fills in where pCLE has checked', 'healthy'); }
    else if (cmd === 'enlarge') { setEnlarged(!S.enlarged); pop(S.enlarged ? 'Enlarge pCLE' : 'Shrink pCLE'); }
    else if (cmd === 'clear') { stopDemo(); clearPins(); pop('Clear pins'); }
    else if (cmd === 'demo') { if (S.demo) stopDemo(); else startDemo(); }
  }

  // ------------------------------------------------------------------ pins
  function nearestPin(x, y) {
    let best = null, bd = 1e9;
    for (const q of S.pins[S.scene]) { const d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = q; } }
    return best ? { pin: best, dist: bd } : null;
  }
  function addPin(x, y, cls, conf, replace) {
    const pins = S.pins[S.scene];
    if (replace) pins.splice(pins.indexOf(replace), 1);
    const pin = { x, y, cls, conf: Math.round(conf * 100), t: performance.now() };
    pins.push(pin); buzz(12);
    if (S.scene === 'biopsy') {
      if (cls === 'tumour' && conf >= 0.85) {
        if (!S.best || pin.conf > S.best.conf) S.best = pin;
        once('b-tumour', 'Viable tumour confirmed · sample here', 'tumour');
      } else if (cls === 'necrosis') once('b-necrosis', 'Necrosis · a sample here may give no diagnosis', 'amber');
      else if (cls === 'healthy') once('b-healthy', 'Healthy tissue · no sample here', 'healthy');
    } else if (cls !== 'uncertain') {
      if (cls === 'tumour' && tissueAt('margin', x, y).visible < 0.25) once('m-beyond', 'Tumour where hardly anything glows', 'tumour');
      let n = 0;
      for (const pl of LINE) for (const q of pl) { if (!q.ok && Math.hypot(q.x - x, q.y - y) < CONFIRM_R) q.ok = true; if (q.ok) n++; }
      for (const pl of BAND) for (const q of pl) if (Math.hypot(q.x - x, q.y - y) < CONFIRM_R + 25) q.hide = true;
      S.coverage = n / LINE_N;
      if (S.coverage >= 0.9 && !S.marginDone) {
        S.marginDone = true; S.coverage = 1; LINE.forEach((pl) => pl.forEach((q) => { q.ok = true; })); BAND.forEach((pl) => pl.forEach((q) => { q.hide = true; }));
        toast('Resection line confirmed · compare it with the glow', 'healthy', 4600); buzz([20, 60, 30]);
        S.compare = true; syncChips();
      }
    }
    updateTally();
  }
  function updateTally() {
    const pins = S.pins[S.scene], n = (c) => pins.filter((q) => q.cls === c).length;
    const item = (c, word) => `<span><i class="dot" style="background:${COL[c]}"></i>${n(c)} ${word}</span>`;
    let html;
    if (S.scene === 'biopsy') {
      html = item('tumour', 'tumour') + item('necrosis', 'necrosis') + item('healthy', 'healthy') +
        (S.best ? '<span class="goal done">Biopsy site confirmed ✓</span>' : '<span class="goal">Site not confirmed</span>');
    } else {
      const pct = Math.round(S.coverage * 100);
      html = item('tumour', 'tumour') + item('healthy', 'clear') + item('uncertain', 're-check') +
        (S.marginDone ? '<span class="goal done">Resection line ✓</span>' : `<span class="goal"><i class="prog"><i style="width:${pct}%"></i></i>Line ${pct}%</span>`);
    }
    set($('#tally'), 'html', html);
  }

  // ------------------------------------------------------------------ probe input
  function scenePos(e) { const r = stage.getBoundingClientRect(); return [clamp((e.clientX - r.left) / S.s, 0, W), clamp((e.clientY - r.top) / S.s, 0, H)]; }
  function probeDown(x, y, touch, virtual) {
    P.on = true; P.touch = touch; P.virtual = virtual; P.x = x; P.y = y; P.pt = performance.now(); P.since = P.pt; P.speed = 0;
    P.d = Math.max(P.d > 250 ? 170 : P.d, CONTACT_UM); S.dwell = 0; S.dwellKey = null; R.holdUntil = 0; R.held = false; R.conf = 0;
    hideHint();
  }
  function probeMove(x, y, now) {
    const dt = Math.max(now - P.pt, 4) / 1000, v = Math.hypot(x - P.x, y - P.y) * S.s / dt;      // CSS px per second
    P.speed += (v - P.speed) * Math.min(1, dt / 0.09); P.x = x; P.y = y; P.pt = now;
  }
  function probeUp() { if (!P.on) return; P.on = false; if (R.state !== 'idle' && R.state !== 'acquiring') { R.holdUntil = performance.now() + 1700; R.held = true; } }
  stage.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    stopDemo(); e.preventDefault();
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    const [x, y] = scenePos(e); probeDown(x, y, e.pointerType !== 'mouse', false);
  });
  stage.addEventListener('pointermove', (e) => {
    const [x, y] = scenePos(e);
    if (P.on && !P.virtual) probeMove(x, y, performance.now());
    else if (!P.on && e.pointerType === 'mouse') { P.hover = true; P.x = x; P.y = y; }
  });
  const release = () => { if (!P.virtual) probeUp(); };
  stage.addEventListener('pointerup', release); stage.addEventListener('pointercancel', release);
  stage.addEventListener('pointerleave', () => { P.hover = false; });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => { e.preventDefault(); setLift(S.lift + (e.deltaY < 0 ? 10 : -10)); }, { passive: false });
  function setLift(v) { S.lift = clamp(Math.round(v / 5) * 5, 0, 300); $('#lift').value = S.lift; $('#lift-out').textContent = '+' + S.lift + ' µm'; }

  // ------------------------------------------------------------------ the scripted read-out
  function step(now, dt) {
    const t = now / 1000;
    const wt = S.fl ? 1 : 0;
    if (S.wipe !== wt) { S.wipe = clamp(S.wipe + Math.sign(wt - S.wipe) * dt / 0.75, 0, 1); applyWipe(); }

    if (now - P.pt > 70) P.speed *= Math.exp(-dt / 0.12);
    const rush = P.virtual ? 0 : clamp((P.speed - 50) * 0.7, 0, 220);          // moving fast lifts the probe
    const target = P.on ? CONTACT_UM + S.lift + P.demoLift + rush : 300;
    P.d += (target - P.d) * (1 - Math.exp(-dt / (target < P.d ? 0.16 : 0.11)));
    if (!P.on) {
      if (R.state !== 'idle' && now > R.holdUntil) { R.state = 'idle'; R.held = false; }
      S.dwell = 0; return;
    }
    const d = clamp(P.d + 2.5 * Math.sin(t * 3.1) + 1.2 * Math.sin(t * 7.3), 0, 400);
    const ti = tissueAt(S.scene, P.x, P.y), base = Math.min(ti.base, 0.975);
    const g = d <= FOCUS_UM ? 1 : Math.exp(-(((d - FOCUS_UM) / 110) ** 2));     // how much of the evidence survives the blur
    let cls = ti.cls, conf;
    if (S.model === 'aware') conf = 0.5 + (base - 0.5) * g + 0.012 * g * Math.sin(t * 5.3 + P.x * 0.05);
    else if (d <= NAIVE_FAILS_UM) conf = base + 0.01 * Math.sin(t * 5.3);
    else { cls = 'healthy'; conf = 0.992 + 0.006 * Math.sin(t * 4.1); }         // blurred frames all look like the smooth class to it
    conf = clamp(conf, 0.34, 0.998);
    R.conf = R.conf ? R.conf + (conf - R.conf) * (1 - Math.exp(-dt / 0.1)) : conf;
    R.cls = cls; R.d = d; R.truth = ti.cls;
    R.reason = (S.model === 'aware' && g < 0.8) ? 'far' : 'mixed';
    R.state = (now - P.since < 380) ? 'acquiring' : (R.conf < 0.7 ? 'uncertain' : 'result');

    // hold still (or move slowly) and a pin is set
    const key = R.state === 'result' ? cls : (R.state === 'uncertain' && R.reason === 'mixed' ? 'uncertain' : null);
    if (key !== S.dwellKey) { S.dwellKey = key; S.dwell = 0; }
    if (!key) return;
    const near = nearestPin(P.x, P.y), gap = Math.max(PIN_GAP, 22 / S.s);
    let replace = null;
    if (near && near.dist < gap) {
      const better = near.pin.cls !== key ? key !== 'uncertain' : R.conf * 100 > near.pin.conf + 4;      // a clearer reading replaces the old pin
      if (better) replace = near.pin; else { S.dwell = 0; return; }
    }
    S.dwell += dt / (key === 'uncertain' ? 0.9 : 0.45);
    if (S.dwell >= 1) { addPin(P.x, P.y, key, R.conf, replace); S.dwell = 0; }
  }

  // ------------------------------------------------------------------ read-out panel
  function renderHud() {
    const st = R.state, cls = st === 'uncertain' ? 'uncertain' : R.cls;
    if (hud.dataset.state !== st) hud.dataset.state = st;
    set($('#hud-title'), 'text', R.held ? 'pCLE · LAST READING' : (S.scene === 'margin' ? 'pCLE · MARGIN' : 'pCLE · LIVE'));
    const col = (st === 'result' || st === 'uncertain') ? COL[cls] : '#ffffff';
    if (cache.get('col') !== col) { cache.set('col', col); hud.style.setProperty('--cls', col); }
    if (st === 'idle') {
      set($('#r-class'), 'html', 'Place probe<br>on tissue'); set($('#r-dist'), 'text', 'Probe–tissue distance –'); set($('#r-focus'), 'text', ''); set($('#r-truth'), 'text', '');
      return;
    }
    if (st === 'acquiring') set($('#r-class'), 'html', 'Analysing ' + '·'.repeat(1 + (Math.floor(performance.now() / 110) % 3)));
    else {
      set($('#r-class'), 'html', LABEL[cls]);
      const pct = Math.round(R.conf * 100);
      set($('#r-conf'), 'text', pct + '%');
      if (cache.get('bar') !== pct) { cache.set('bar', pct); $('#r-bar').style.width = pct + '%'; }
    }
    if (S.model === 'aware') {
      set($('#r-dist'), 'text', 'Probe–tissue ≈ ' + Math.round(R.d / 5) * 5 + ' µm');
      const ok = R.d <= FOCUS_UM;
      set($('#r-focus'), 'text', ok ? 'in focus' : 'out of focus · move closer'); set($('#r-focus'), 'class', ok ? 'ok' : 'far');
      set($('#r-truth'), 'text', '');
    } else {
      set($('#r-dist'), 'text', 'Probe–tissue: not estimated'); set($('#r-focus'), 'text', 'no focus check'); set($('#r-focus'), 'class', 'off');
      if (st === 'acquiring') set($('#r-truth'), 'text', '');
      else { const good = R.truth === R.cls; set($('#r-truth'), 'text', good ? '✓ matches the tissue' : '✕ wrong · the tissue is ' + NICE[R.truth].toLowerCase()); set($('#r-truth'), 'class', 'truth ' + (good ? 'ok' : 'bad')); }
    }
  }

  // ------------------------------------------------------------------ live pCLE inset (real frames of the tissue proxies)
  const gainImg = new Image(); gainImg.src = SC.margin.gain;
  const sprites = {};
  for (const c of ['healthy', 'tumour', 'necrosis']) { sprites[c] = new Image(); sprites[c].src = `assets/pcle_${c}.jpg`; }
  const cell = SC.pcle.cell, half = Math.round(cell * 0.275);
  let cur = null, prev = null, fade = 1, lastBlur = -1;
  function drawFrame(o, ox, oy) {
    const img = sprites[o.cls]; if (!img.complete || !img.naturalWidth) return;
    pctx.drawImage(img, o.f * cell + cell / 2 + ox - half, cell / 2 + oy - half, 2 * half, 2 * half, 0, 0, pc.width, pc.height);
  }
  function renderPcle(now, dt) {
    if (R.state === 'idle' || R.held || !P.on) return;
    const f = (((Math.floor(P.x / 110) * 73856093) ^ (Math.floor(P.y / 110) * 19349663)) >>> 0) % SC.pcle.frames;
    const cls = R.truth;                                        // the image shows what is really under the probe
    if (!cur || cur.cls !== cls || cur.f !== f) { prev = cur; cur = { cls, f }; fade = prev ? 0 : 1; }
    fade = Math.min(1, fade + dt / 0.16);
    const j = Math.floor(now / 83);                              // 12 frames per second, like the real probe
    const jx = Math.sin(j * 12.9898) * 1.6, jy = Math.cos(j * 78.233) * 1.6;
    const pan = cell * 0.075, ox = pan * Math.sin(P.x / 61) + jx, oy = pan * Math.cos(P.y / 57) + jy;
    pctx.globalAlpha = 1;
    if (prev && fade < 1) drawFrame(prev, ox, oy);
    pctx.globalAlpha = fade; drawFrame(cur, ox, oy); pctx.globalAlpha = 1;
    // defocus: sigma = d * tan(asin(NA / n)) / 2 with NA 0.39, n 1.33; 1.3 µm per pixel on the 324 px frame
    const sigmaFrame = Math.max(0, R.d - 15) * 0.1534 / 1.3;
    const blur = Math.round(sigmaFrame * (cell / 296) * (S.pcSize / (2 * half)) * 4) / 4;
    if (blur !== lastBlur) { lastBlur = blur; pc.style.filter = blur > 0.2 ? `blur(${blur}px) brightness(${(1 - Math.min(0.25, blur / 80)).toFixed(2)})` : 'none'; }
  }

  // ------------------------------------------------------------------ overlay drawn into the microscope view
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function tag(x, y, text, o = {}) {
    const size = (o.size || 13) * S.kf; ctx.font = `700 ${size}px ${FONT}`;
    const w = ctx.measureText(text).width + size * 1.5, h = size * 1.9;
    let x0 = o.align === 'center' ? x - w / 2 : (o.align === 'right' ? x - w : x);
    x0 = clamp(x0, 4, S.cw - w - 4); const y0 = clamp(y - h / 2, 4, S.ch - h - 4);
    ctx.globalAlpha = o.alpha == null ? 1 : o.alpha; ctx.fillStyle = o.fill || 'rgba(9,11,34,.88)'; rr(x0, y0, w, h, h / 2); ctx.fill();
    ctx.fillStyle = o.color || '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillText(text, x0 + size * 0.75, y0 + h / 2 + 0.5);
    ctx.globalAlpha = 1;
  }
  function strokeRuns(lines, visible) {
    ctx.beginPath();
    for (const pl of lines) { let pen = false; for (const q of pl) { if (visible(q)) { if (pen) ctx.lineTo(q.x * S.s, q.y * S.s); else { ctx.moveTo(q.x * S.s, q.y * S.s); pen = true; } } else pen = false; } }
    ctx.stroke();
  }
  function render(now) {
    const t = now / 1000, s = S.s, k = S.k;
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0); ctx.clearRect(0, 0, S.cw, S.ch); ctx.lineJoin = ctx.lineCap = 'round';
    const pins = S.pins[S.scene];

    if (S.scene === 'biopsy') {
      const T = SC.biopsy.target, a = S.best ? 0.35 : 0.85;
      ctx.globalAlpha = a; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * k; ctx.setLineDash([9 * k, 7 * k]); ctx.lineDashOffset = -t * 6;
      ctx.beginPath(); ctx.arc(T.x * s, T.y * s, T.r * s, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(T.x * s - 7 * k, T.y * s); ctx.lineTo(T.x * s + 7 * k, T.y * s); ctx.moveTo(T.x * s, T.y * s - 7 * k); ctx.lineTo(T.x * s, T.y * s + 7 * k); ctx.stroke();
      ctx.globalAlpha = 1;
      tag(T.x * s, (T.y + T.r) * s + 15 * S.kf, 'Planned target', { align: 'center', alpha: a, size: 12 });
    } else {
      const pulse = 0.6 + 0.25 * Math.sin(t * 4);
      ctx.strokeStyle = COL.uncertain; ctx.globalAlpha = pulse * (0.45 + 0.55 * S.wipe); ctx.lineWidth = 3 * k; ctx.setLineDash([11 * k, 9 * k]);
      strokeRuns(BAND, (q) => !q.hide); ctx.setLineDash([]); ctx.globalAlpha = 1;
      if (S.compare) {
        const checked = pins.filter((q) => q.cls !== 'uncertain');
        if ((S.marginDone || checked.length) && gainImg.complete && gainImg.naturalWidth) {
          ctx.save();
          if (!S.marginDone) { ctx.beginPath(); for (const q of checked) { ctx.moveTo(q.x * s + CONFIRM_R * s, q.y * s); ctx.arc(q.x * s, q.y * s, CONFIRM_R * s, 0, Math.PI * 2); } ctx.clip(); }
          ctx.drawImage(gainImg, 0, 0, S.cw, S.ch); ctx.restore();
        }
        ctx.setLineDash([1, 7 * k]);
        ctx.strokeStyle = 'rgba(9,11,34,.7)'; ctx.lineWidth = 5.5 * k; strokeRuns(GLOW, () => true);
        ctx.strokeStyle = '#FFC2E4'; ctx.lineWidth = 3.2 * k; strokeRuns(GLOW, () => true); ctx.setLineDash([]);
      }
      ctx.strokeStyle = COL.healthy; ctx.lineWidth = 4.5 * k; ctx.shadowColor = COL.healthy; ctx.shadowBlur = 10 * k;
      strokeRuns(LINE, (q) => q.ok); ctx.shadowBlur = 0;
      if (!pins.length && S.wipe > 0.95) {
        let bx = 0, by = 0; for (const q of BAND[0]) { bx += q.x; if (q.y > by) by = q.y; }
        tag(bx / BAND[0].length * s - 60 * s, by * s + 20 * S.kf, 'Where exactly does the tumour end?', { align: 'center', fill: COL.uncertain, color: '#0a0c26' });
      }
      if (S.wipe > 0 && S.wipe < 1) { const xw = ease(S.wipe) * S.cw; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(xw, 0); ctx.lineTo(xw, S.ch); ctx.stroke(); }
    }

    // pins
    const pr = 7.5 * k;
    for (const q of pins) {
      const x = q.x * s, y = q.y * s, age = (now - q.t) / 1000, grow = ease(age / 0.22);
      if (q === S.best) {
        ctx.strokeStyle = COL.tumour; ctx.lineWidth = 2.5 * k; ctx.beginPath(); ctx.arc(x, y, (pr + 9 * k) * (1 + 0.07 * Math.sin(t * 4)), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, (pr + 2.5 * k) * grow, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL[q.cls]; ctx.beginPath(); ctx.arc(x, y, pr * grow, 0, Math.PI * 2); ctx.fill();
      if (q.cls === 'uncertain') { ctx.fillStyle = '#0a0c26'; ctx.font = `800 ${pr * 1.5}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', x, y + 0.5); }
      const left = q.x > W * 0.5, lx = x + (left ? -1 : 1) * (pr + 9 * k);
      const under = P.on && Math.hypot(P.x - q.x, P.y - q.y) < 110;                    // the probe's own label is enough
      if (under) continue;
      if (q === S.best) tag(lx, y, 'Biopsy here · tumour ' + q.conf + '%', { align: left ? 'right' : 'left', fill: DARK.tumour });
      else if (age < 2.8) tag(lx, y, (S.scene === 'margin' && q.cls === 'healthy' ? 'Clear' : NICE[q.cls]) + (q.cls === 'uncertain' ? '' : ' ' + q.conf + '%'), { align: left ? 'right' : 'left', fill: DARK[q.cls], alpha: Math.min(1, (2.8 - age) / 0.5), size: 12 });
    }

    // probe
    if (P.on) {
      const x = P.x * s, y = P.y * s, st = R.state;
      const col = st === 'result' ? COL[R.cls] : (st === 'uncertain' ? COL.uncertain : '#fff');
      const r = Math.max(30 * k, P.touch ? 40 : 0) * (1 + 0.05 * Math.sin(t * 9));
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 5.5 * k; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 3.2 * k; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 4; i++) { const cx = Math.cos(i * Math.PI / 2), cy = Math.sin(i * Math.PI / 2); ctx.moveTo(x + cx * (r + 5 * k), y + cy * (r + 5 * k)); ctx.lineTo(x + cx * (r + 17 * k), y + cy * (r + 17 * k)); }
      ctx.stroke();
      if (!P.touch) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 2.2 * k, 0, Math.PI * 2); ctx.fill(); }
      const prog = st === 'acquiring' ? (now - P.since) / 380 : S.dwell;
      if (prog > 0.02) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3.6 * k; ctx.beginPath(); ctx.arc(x, y, r + 9 * k, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, prog)); ctx.stroke(); }
      const above = y - r - 34 * k > 44, ty = above ? y - r - 34 * k : y + r + 34 * k;
      if (st === 'uncertain') tag(x, ty, R.reason === 'far' ? 'Low confidence · move closer' : 'Mixed signal · check again', { align: 'center', fill: COL.uncertain, color: '#0a0c26' });
      else if (st === 'result') tag(x, ty, LABEL[R.cls] + ' ' + Math.round(R.conf * 100) + '%', { align: 'center', fill: DARK[R.cls] });
      if (P.virtual) { ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(x, y, 5 * k, 0, Math.PI * 2); ctx.fill(); }
    } else if (P.hover && !S.demo) {
      ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 2 * k; ctx.setLineDash([5 * k, 5 * k]);
      ctx.beginPath(); ctx.arc(P.x * s, P.y * s, 30 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  // ------------------------------------------------------------------ auto demo (a scripted probe)
  const wait = (tok, ms) => new Promise((res, rej) => { const t0 = performance.now(); const f = (now) => { if (tok.cancel) rej(new Error('stopped')); else if (now - t0 >= ms) res(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  function glide(tok, x1, y1, ms, hop = 0, liftEnd = 0) {
    const x0 = P.x, y0 = P.y, l0 = P.demoLift, t0 = performance.now();
    return new Promise((res, rej) => {
      const f = (now) => {
        if (tok.cancel) return rej(new Error('stopped'));
        const u = clamp((now - t0) / ms, 0, 1), e = ease(u);
        probeMove(lerp(x0, x1, e), lerp(y0, y1, e), now);
        P.demoLift = lerp(l0, liftEnd, e) + hop * Math.sin(Math.PI * u);
        if (u >= 1) res(); else requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
  }
  async function demoBiopsy(tok) {
    const D = SC.biopsy.demo;
    probeDown(D.healthy[0], D.healthy[1], false, true); await wait(tok, 1700);
    await glide(tok, SC.biopsy.target.x, SC.biopsy.target.y, 1200, 190); await wait(tok, 1900);
    await glide(tok, D.tumour[0], D.tumour[1], 1200, 60, 150); await wait(tok, 1900);          // too far away: an honest "move closer"
    await glide(tok, D.tumour[0], D.tumour[1], 700, 0, 0); await wait(tok, 1700);
    run('enlarge'); await wait(tok, 2600); run('enlarge'); await wait(tok, 500);
  }
  async function demoMargin(tok) {
    if (!S.fl) { setFl(true); pop('Fluorescence view'); await wait(tok, 1700); }
    pop('Check margin with pCLE'); await wait(tok, 1500);
    const tm = MAP.margin.tumour;
    for (const pl of LINE) {
      // zigzag across the line so that both sides get sampled
      const path = []; let arc = 0;
      for (let i = 0; i < pl.length; i++) {
        const a = pl[Math.max(0, i - 2)], b = pl[Math.min(pl.length - 1, i + 2)], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        let nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len;
        if (sample(tm, pl[i].x + nx * 24, pl[i].y + ny * 24) > sample(tm, pl[i].x - nx * 24, pl[i].y - ny * 24)) { nx = -nx; ny = -ny; }   // n points away from the tumour
        if (i) arc += Math.hypot(pl[i].x - pl[i - 1].x, pl[i].y - pl[i - 1].y);
        const off = -10 + 26 * Math.sin(arc / 70);
        path.push({ x: clamp(pl[i].x + nx * off, 6, W - 6), y: clamp(pl[i].y + ny * off, 6, H - 6), arc });
      }
      probeDown(path[0].x, path[0].y, false, true);
      const t0 = performance.now(), speed = 170;
      await new Promise((res, rej) => {
        let i = 0;
        const f = (now) => {
          if (tok.cancel) return rej(new Error('stopped'));
          const sArc = (now - t0) / 1000 * speed;
          while (i < path.length - 2 && path[i + 1].arc < sArc) i++;
          const a = path[i], b = path[i + 1], u = clamp((sArc - a.arc) / Math.max(1e-3, b.arc - a.arc), 0, 1);
          probeMove(lerp(a.x, b.x, u), lerp(a.y, b.y, u), now);
          if (sArc >= arc) res(); else requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      });
      await wait(tok, 700); probeUp();
    }
  }
  function startDemo() {
    stopDemo(); clearPins(); hideHint();
    const tok = { cancel: false }; S.demo = tok; syncChips();
    (S.scene === 'biopsy' ? demoBiopsy : demoMargin)(tok).catch(() => {}).then(() => {
      if (S.demo !== tok) return;
      S.demo = null; P.demoLift = 0; probeUp(); P.virtual = false; syncChips();
    });
  }
  function stopDemo() {
    if (!S.demo) return;
    S.demo.cancel = true; S.demo = null; P.demoLift = 0;
    if (P.virtual) { probeUp(); P.virtual = false; }
    syncChips();
  }

  // ------------------------------------------------------------------ voice commands (experimental, Web Speech API)
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listening = false;
  function heard(text) {
    const s = text.toLowerCase();
    if (/fluor|blue light|five|5.?ala/.test(s)) { if (!(S.scene === 'margin' && S.fl)) run('fl'); }
    else if (/white/.test(s)) { if (S.scene === 'margin' && S.fl) run('fl'); }
    else if (/compar|versus|difference/.test(s)) run('compare');
    else if (/enlarge|bigger|zoom/.test(s)) { if (!S.enlarged) run('enlarge'); }
    else if (/shrink|smaller|reduce/.test(s)) { if (S.enlarged) run('enlarge'); }
    else if (/clear|reset|remove/.test(s)) run('clear');
    else if (/margin|edge/.test(s)) { setScene('margin'); pop('Check margin with pCLE'); }
    else if (/biops/.test(s)) { setScene('biopsy'); pop('Confirm biopsy site'); }
    else if (/demo/.test(s)) run('demo');
  }
  function setMic(on) {
    listening = on; $('#btn-mic').setAttribute('aria-pressed', on); $('#mic-label').textContent = on ? 'Listening' : 'Voice';
    if (!on) { try { rec && rec.stop(); } catch (e) { /* already stopped */ } return; }
    rec = new SR(); rec.lang = 'en-US'; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) heard(e.results[i][0].transcript); };
    rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') { setMic(false); toast('No microphone access · tap the commands instead', 'amber'); } };
    rec.onend = () => { if (listening) { try { rec.start(); } catch (e) { setMic(false); } } };
    try { rec.start(); toast('Listening · say “Fluorescence view” or “Enlarge pCLE”'); } catch (e) { setMic(false); }
  }
  if (SR) { $('#btn-mic').hidden = false; $('#btn-mic').addEventListener('click', () => setMic(!listening)); }

  // ------------------------------------------------------------------ wiring
  document.querySelectorAll('.cases button').forEach((b) => b.addEventListener('click', () => { if (b.dataset.case !== S.scene) setScene(b.dataset.case); }));
  document.querySelectorAll('.chip[data-cmd]').forEach((b) => b.addEventListener('click', () => run(b.dataset.cmd)));
  document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => setModel(b.dataset.model)));
  $('#lift').addEventListener('input', (e) => setLift(+e.target.value));
  document.querySelectorAll('#light-switch button').forEach((b) => b.addEventListener('click', () => { const on = b.dataset.light === 'fl'; if (on !== S.fl) { clearTimeout(flTimer); setFl(on); pop(on ? 'Fluorescence view' : 'White light'); } }));
  for (const ev of ['pointerdown', 'pointermove']) $('#light-switch').addEventListener(ev, (e) => { e.stopPropagation(); P.hover = false; });
  const qrPop = $('#qr-pop');
  function toggleQr(on) { qrPop.hidden = on == null ? !qrPop.hidden : !on; }
  $('#btn-qr').addEventListener('click', () => toggleQr(true)); qrPop.addEventListener('click', () => toggleQr(false));
  const fsEl = document.documentElement;
  if (fsEl.requestFullscreen) { $('#btn-fs').hidden = false; $('#btn-fs').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else fsEl.requestFullscreen().catch(() => {}); }); }
  const about = $('#about');
  $('#btn-info').addEventListener('click', () => { if (about.showModal) about.showModal(); else about.setAttribute('open', ''); });
  about.addEventListener('click', (e) => { if (e.target === about) about.close(); });
  window.addEventListener('keydown', (e) => {
    if (about.open || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === '1') setScene('biopsy'); else if (k === '2') setScene('margin');
    else if (k === 'f') run('fl'); else if (k === 'x') run('compare'); else if (k === 'q') toggleQr(); else if (k === 'escape') toggleQr(false); else if (k === 'e') run('enlarge'); else if (k === 'c') run('clear'); else if (k === 'd') run('demo');
    else if (k === 'm') setModel(S.model === 'aware' ? 'naive' : 'aware');
    else if (k === 'arrowup') { setLift(S.lift + 10); e.preventDefault(); } else if (k === 'arrowdown') { setLift(S.lift - 10); e.preventDefault(); }
  });
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    $('#hint-title').textContent = 'Your mouse is the pCLE probe';
    $('#hint-text').textContent = 'Click and hold on the tissue for a reading. Move slowly to stay in focus, scroll to lift the probe.';
  } else $('#hint-text').textContent = 'Touch the tissue and hold still for a reading. Move slowly to stay in focus.';

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    step(now, dt); renderHud(); renderPcle(now, dt); render(now);
    requestAnimationFrame(frame);
  }
  const q = new URLSearchParams(location.search);
  setScene(q.get('case') === 'margin' ? 'margin' : 'biopsy');
  setLift(0);
  requestAnimationFrame(frame);
  if (q.has('demo')) setTimeout(startDemo, 1200);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.HS = { S, R, P, run, setScene, setModel, setLift, startDemo, stopDemo, probeDown, probeMove, probeUp, tissueAt };   // handy in the console
})();
