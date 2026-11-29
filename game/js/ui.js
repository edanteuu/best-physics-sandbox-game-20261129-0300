// ui.js — the DOM half of Tumbleworks: the build toolbar, the challenge
// card, the physics sliders, the save/share panel and the toasts. The canvas
// draws the world; this module draws everything the player clicks.

import { PARTS, TOOL_ORDER } from './parts.js';
import { CHALLENGES } from './levels.js';

const $ = (id) => document.getElementById(id);

let game = null;

export function initUI(g) {
  game = g;
  buildToolbar();
  buildChallengeSelect();
  $('btnPlay').addEventListener('click', () => game.onPlay());
  $('btnTest').addEventListener('click', () => game.onTest());
  $('btnReset').addEventListener('click', () => game.onReset());
  $('btnClear').addEventListener('click', () => game.onClear());
  $('btnMute').addEventListener('click', () => game.onMute());
  $('btnQuake').addEventListener('click', () => game.onQuake());
  $('btnBoom').addEventListener('click', () => game.onDetonate());
  $('btnHelp').addEventListener('click', () => { $('helpOverlay').classList.remove('hidden'); });
  $('helpClose').addEventListener('click', () => { $('helpOverlay').classList.add('hidden'); });
  $('challengeSelect').addEventListener('change', (e) => game.onChallenge(e.target.value));
  $('gravityRange').addEventListener('input', (e) => game.onGravity(Number(e.target.value)));
  $('windRange').addEventListener('input', (e) => game.onWind(Number(e.target.value)));
  $('timeRange').addEventListener('input', (e) => game.onTime(Number(e.target.value)));
  $('btnSave').addEventListener('click', () => game.onSave($('saveName').value.trim()));
  $('btnLoad').addEventListener('click', () => game.onLoad($('saveList').value));
  $('btnDelete').addEventListener('click', () => game.onDelete($('saveList').value));
  $('btnShare').addEventListener('click', () => game.onShare());
  $('btnCopyShare').addEventListener('click', () => {
    const out = $('shareOut');
    out.select();
    navigator.clipboard?.writeText(out.value).catch(() => document.execCommand('copy'));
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
    b.innerHTML = `<span class="tool-ico">${toolIcon(id)}</span><span class="tool-name">${p.name}</span><span class="tool-key">${p.key}</span>`;
    b.addEventListener('click', () => game.onTool(id));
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
  const names = Object.keys(game.listSaves());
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
  // card: {title, goal, hint, stars} | null for sandbox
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
  //     progress, testing, result, gravity, wind, timeScale, running}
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
