// ui.js — the DOM half of Tumbleworks: the build toolbar, the challenge
// card, the physics sliders, the save/share panel and the toasts. The
// canvas draws the world; this module draws everything the player clicks.
//
// initUI() takes a callbacks object from main.js and wires every control
// in index.html to it. Nothing here knows about physics or scoring — it
// only reads state handed in and calls back out.

import { PARTS, TOOL_ORDER } from './parts.js';
import { CHALLENGES } from './levels.js';

const $ = (id) => document.getElementById(id);

let cb = null;

// Attach a listener only when the element actually exists, so a missing
// id degrades to a dead button instead of a boot crash.
function on(id, event, fn) {
  const el = $(id);
  if (el) el.addEventListener(event, fn);
}

export function initUI(callbacks) {
  cb = callbacks;
  buildToolbar();
  buildChallengeSelect();
  on('btnPlay', 'click', () => cb.onPlay());
  on('btnTest', 'click', () => cb.onTest());
  on('btnReset', 'click', () => cb.onReset());
  on('btnClear', 'click', () => cb.onClear());
  on('btnMute', 'click', () => cb.onMute());
  on('btnQuake', 'click', () => cb.onQuake());
  on('btnBoom', 'click', () => cb.onDetonate());
  on('btnHelp', 'click', () => $('helpOverlay')?.classList.remove('hidden'));
  on('helpClose', 'click', () => $('helpOverlay')?.classList.add('hidden'));
  on('challengeSelect', 'change', (e) => cb.onChallenge(e.target.value));
  on('gravityRange', 'input', (e) => cb.onGravity(Number(e.target.value)));
  on('windRange', 'input', (e) => cb.onWind(Number(e.target.value)));
  on('timeRange', 'input', (e) => cb.onTime(Number(e.target.value)));
  on('btnSave', 'click', () => cb.onSave($('saveName').value.trim()));
  on('btnLoad', 'click', () => cb.onLoad($('saveList').value));
  on('btnDelete', 'click', () => cb.onDelete($('saveList').value));
  on('btnShare', 'click', () => cb.onShare());
  on('btnCopyShare', 'click', () => {
    const out = $('shareOut');
    out.select();
    if (navigator.clipboard) {
      navigator.clipboard.writeText(out.value).catch(() => document.execCommand('copy'));
    } else {
      document.execCommand('copy');
    }
    toast('Share code copied — paste it to a friend.');
  });
  refreshSaveList();
}

function buildToolbar() {
  const bar = $('toolbar');
  bar.innerHTML = '';
  for (const id of TOOL_ORDER) {
    const p = PARTS[id];
    const b = document.createElement('button');
    b.className = 'tool';
    b.dataset.tool = id;
    b.title = `${p.name} — ${p.blurb}`;
    b.innerHTML = `<span class="tool-ico">${toolIcon(id)}</span>`
      + `<span class="tool-name">${p.name}</span>`
      + `<span class="tool-key">${p.key}</span>`
      + `<span class="tool-cost">${p.cost ? `${p.cost} scrap` : 'free'}</span>`;
    b.addEventListener('click', () => cb.onTool(id));
    bar.appendChild(b);
  }
  const hint = document.createElement('div');
  hint.className = 'tool-hint';
  hint.id = 'toolHint';
  bar.appendChild(hint);
}

function toolIcon(id) {
  // Tiny inline glyphs, drawn as text — no image files to load.
  return {
    grab: '✋', beamWood: '🪵', beamSteel: '▬', rope: '〰', spring: '∿',
    wheel: '◉', balloon: '🎈', rocket: '🚀', block: '▣', glass: '◇',
    tnt: '🧨', ball: '●', crate: '▤', erase: '⌫',
  }[id] ?? '•';
}

function buildChallengeSelect() {
  const sel = $('challengeSelect');
  const free = document.createElement('option');
  free.value = 'sandbox';
  free.textContent = '★ Free Sandbox — build anything';
  sel.appendChild(free);
  for (const c of CHALLENGES) {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = `${c.n}. ${c.name} — ${c.goal}`;
    sel.appendChild(o);
  }
}

export function refreshSaveList() {
  const sel = $('saveList');
  const names = Object.keys(cb?.listSaves?.() ?? {});
  sel.innerHTML = '';
  if (!names.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = '(no saved builds yet)';
    sel.appendChild(o);
    return;
  }
  for (const n of names.sort()) {
    const o = document.createElement('option');
    o.value = n;
    o.textContent = n;
    sel.appendChild(o);
  }
}

export function setTool(id) {
  document.querySelectorAll('.tool').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === id);
  });
  const p = PARTS[id];
  $('toolHint').textContent = p ? `${p.name}: ${p.blurb}` : '';
  $('statusHint').textContent = p ? p.blurb : '';
}

export function setRunning(running) {
  $('btnPlay').textContent = running ? '⏸ Pause' : '▶ Play';
  $('btnPlay').classList.toggle('live', running);
  document.body.classList.toggle('running', running);
}

export function setMuted(m) {
  $('btnMute').textContent = m ? '🔇 Muted' : '🔊 Sound';
}

export function showChallenge(card) {
  // card: {n, name, goal, hint, stars} | null for the free sandbox.
  if (!card) {
    $('chName').textContent = 'FREE SANDBOX';
    $('chGoal').textContent = 'Build anything. No budget, no timer — just physics.';
    $('chHint').textContent = 'Try the starter rig: drive the cart with A / D, or blow the tower up with TNT.';
    $('chStars').textContent = '';
    $('chProgressWrap').style.display = 'none';
    $('chResult').textContent = '';
    return;
  }
  $('chName').textContent = `CHALLENGE ${card.n}/8 — ${card.name}`;
  $('chGoal').textContent = card.goal;
  $('chHint').textContent = card.hint;
  $('chStars').textContent = card.stars ? '★'.repeat(card.stars) + '☆'.repeat(3 - card.stars) : '☆☆☆';
  $('chProgressWrap').style.display = 'block';
  $('chResult').textContent = '';
}

export function updateHUD(s) {
  // s: {joints, sticks, bodies, cost, budget, stars, totalStars, score,
  //     progress, detail, testing, result, gravity, wind, timeScale, running}
  $('statParts').textContent = `${s.joints} joints · ${s.sticks} beams · ${s.bodies} bodies`;
  const costEl = $('statCost');
  costEl.textContent = s.budget >= 99999 ? `${s.cost} scrap` : `${s.cost} / ${s.budget} scrap`;
  costEl.classList.toggle('over', s.cost > s.budget);
  $('statStars').textContent = `★ ${s.totalStars}/24`;
  $('statScore').textContent = `Score ${s.score}`;
  if (s.testing) {
    $('chProgress').style.width = `${Math.round(s.progress * 100)}%`;
    $('chProgressLabel').textContent = `${Math.round(s.progress * 100)}% — ${s.detail ?? ''}`;
  }
  $('gravityVal').textContent = `${s.gravity.toFixed(2)}×`;
  $('windVal').textContent = `${s.wind > 0 ? '+' : ''}${Math.round(s.wind)}`;
  $('timeVal').textContent = `${s.timeScale.toFixed(2)}×`;
  if (s.result) {
    const r = s.result;
    $('chResult').innerHTML = r.won
      ? `<span class="win">★ ${'★'.repeat(r.stars)} — ${r.detail ?? 'Challenge complete!'}</span>`
      : `<span class="lose">${r.detail ?? 'Not yet — rebuild and test again.'}</span>`;
    $('chStars').textContent = r.stars ? '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) : '☆☆☆';
  }
}

let toastTimer = null;
export function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
