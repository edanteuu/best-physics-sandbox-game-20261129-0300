(function () {
  'use strict';

  // TumbleUI: builds the toolbar, HUD, challenge panel and side panel, and
  // keeps them fresh every frame. It never touches the physics world
  // directly — every button calls a method on the game controller.
  var PART_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];

  var last = {};
  var els = {};
  var gameRef = null;
  var challengeButtons = {};
  var partButtons = {};
  var toolButtons = {};

  function el(id) {
    return document.getElementById(id);
  }

  function setText(node, value) {
    if (node && node._lastText !== value) {
      node._lastText = value;
      node.textContent = value;
    }
  }

  function setWidth(node, pct) {
    var v = String(pct);
    if (node && node._lastWidth !== v) {
      node._lastWidth = v;
      node.style.width = v + '%';
    }
  }

  function starString(n) {
    var s = '';
    for (var i = 0; i < 3; i++) { s += (i < (n || 0) ? '★' : '☆'); }
    return s;
  }

  function challengeDefs() {
    var defs = [];
    try {
      var raw = window.TumbleLevels && window.TumbleLevels.CHALLENGES;
      if (Array.isArray(raw)) {
        defs = raw.slice();
      } else if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(function (k) {
          var d = raw[k];
          defs.push({ id: d.id || k, name: d.name || k, short: d.short || d.name || k });
        });
      }
    } catch (e) { /* ignore */ }
    if (!defs.length) {
      defs = [
        { id: 'span', name: 'First Span', short: 'Span' },
        { id: 'tower', name: 'Sky Tower', short: 'Tower' },
        { id: 'rover', name: 'Rover Run', short: 'Rover' },
        { id: 'catapult', name: 'Catapult Strike', short: 'Catapult' },
        { id: 'wrecking', name: 'Wrecking Crew', short: 'Wrecking' },
        { id: 'balloon', name: 'Balloon Lift', short: 'Balloon' },
        { id: 'quake', name: 'Quake-Proof', short: 'Quake' },
        { id: 'domino', name: 'Domino Cascade', short: 'Domino' }
      ];
    }
    var hasSandbox = defs.some(function (d) { return d.id === 'sandbox'; });
    if (!hasSandbox) {
      defs.push({ id: 'sandbox', name: 'Free Sandbox', short: 'Sandbox' });
    }
    return defs;
  }

  function partDefs() {
    try {
      if (window.TumbleParts && Array.isArray(window.TumbleParts.PARTS)) {
        return window.TumbleParts.PARTS;
      }
    } catch (e) { /* ignore */ }
    return [
      { id: 'wood-beam', name: 'Wood Beam', cost: 10, color: '#9c6b3c' },
      { id: 'steel-beam', name: 'Steel Beam', cost: 25, color: '#8fa3b8' },
      { id: 'rope', name: 'Rope', cost: 6, color: '#c8a06a' },
      { id: 'spring', name: 'Spring', cost: 14, color: '#b8c4d0' },
      { id: 'wheel', name: 'Wheel', cost: 30, color: '#23262b' },
      { id: 'balloon', name: 'Balloon', cost: 20, color: '#e83e3e' },
      { id: 'rocket', name: 'Rocket', cost: 40, color: '#e8e8ea' },
      { id: 'wood-block', name: 'Wood Block', cost: 15, color: '#a9743f' },
      { id: 'glass-pane', name: 'Glass Pane', cost: 12, color: '#bedff2' },
      { id: 'tnt', name: 'TNT Barrel', cost: 35, color: '#c0271f' },
      { id: 'test-ball', name: 'Test Ball', cost: 5, color: '#f07f1a' },
      { id: 'crate', name: 'Crate', cost: 12, color: '#c49a5e' }
    ];
  }

  function buildPartButtons(game, container) {
    if (!container) { return; }
    container.innerHTML = '';
    partButtons = {};
    var defs = partDefs();
    defs.forEach(function (def, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'part-btn';
      btn.dataset.part = def.id;
      btn.title = (def.desc || def.name) + ' — ' + def.cost + ' scrap';
      var sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.backgroundColor = def.color || '#888888';
      var nm = document.createElement('span');
      nm.className = 'part-name';
      nm.textContent = def.name;
      var cost = document.createElement('span');
      cost.className = 'part-cost';
      cost.textContent = def.cost + ' scrap';
      var key = document.createElement('span');
      key.className = 'part-key';
      key.textContent = PART_KEYS[idx] || '';
      btn.appendChild(sw);
      btn.appendChild(nm);
      btn.appendChild(cost);
      btn.appendChild(key);
      btn.addEventListener('click', function () {
        game.selectPart(def.id);
        if (window.TumbleAudio) { window.TumbleAudio.play('click'); }
      });
      container.appendChild(btn);
      partButtons[def.id] = btn;
    });
  }

  function buildToolButtons(game, container) {
    if (!container) { return; }
    container.innerHTML = '';
    toolButtons = {};
    var tools = [
      { id: 'grab', name: 'Grab', hint: 'Drag joints to shake structures', key: 'G' },
      { id: 'erase', name: 'Erase', hint: 'Click a part to remove it, full refund', key: 'E' }
    ];
    tools.forEach(function (t) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool-btn';
      btn.dataset.tool = t.id;
      btn.title = t.hint;
      btn.textContent = t.name + '  [' + t.key + ']';
      btn.addEventListener('click', function () {
        game.selectTool(t.id);
        if (window.TumbleAudio) { window.TumbleAudio.play('click'); }
      });
      container.appendChild(btn);
      toolButtons[t.id] = btn;
    });
  }

  function buildChallengeButtons(game, container) {
    if (!container) { return; }
    container.innerHTML = '';
    challengeButtons = {};
    challengeDefs().forEach(function (def) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'challenge-btn';
      btn.dataset.challenge = def.id;
      var nm = document.createElement('span');
      nm.className = 'challenge-name';
      nm.textContent = def.short || def.name;
      var st = document.createElement('span');
      st.className = 'challenge-stars';
      st.textContent = '☆☆☆';
      btn.appendChild(nm);
      btn.appendChild(st);
      btn.title = def.name;
      btn.addEventListener('click', function () {
        game.setChallenge(def.id);
        if (window.TumbleAudio) { window.TumbleAudio.play('click'); }
      });
      container.appendChild(btn);
      challengeButtons[def.id] = btn;
    });
  }

  function refreshSaveList(game) {
    var listBox = el('save-list');
    if (!listBox) { return; }
    listBox.innerHTML = '';
    var names = [];
    try { names = (window.TumbleSave && window.TumbleSave.list()) || []; } catch (e) { names = []; }
    if (!names.length) {
      var empty = document.createElement('div');
      empty.className = 'save-empty';
      empty.textContent = 'No saved builds yet.';
      listBox.appendChild(empty);
      return;
    }
    names.forEach(function (name) {
      var row = document.createElement('div');
      row.className = 'save-row';
      var loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'save-load-btn';
      loadBtn.textContent = name;
      loadBtn.addEventListener('click', function () {
        game.loadBuild(name);
      });
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'save-del-btn';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () {
        try { window.TumbleSave.remove(name); } catch (e) { /* ignore */ }
        refreshSaveList(game);
      });
      row.appendChild(loadBtn);
      row.appendChild(delBtn);
      listBox.appendChild(row);
    });
  }

  function wireControls(game) {
    function bindBtn(id, fn) {
      var b = el(id);
      if (b) {
        b.addEventListener('click', function () {
          fn();
          if (window.TumbleAudio) { window.TumbleAudio.play('click'); }
        });
      }
    }
    bindBtn('btn-pause', function () { game.togglePause(); });
    bindBtn('btn-quake', function () { game.quake(); });
    bindBtn('btn-drive', function () { game.toggleDrive(); });
    bindBtn('btn-test', function () { game.testChallenge(); });
    bindBtn('btn-clear', function () { game.clearBuild(); });
    bindBtn('btn-sound', function () { game.toggleMute(); });
    bindBtn('btn-save', function () {
      var input = el('save-name');
      var name = input ? input.value.trim() : '';
      game.saveBuild(name);
      refreshSaveList(game);
    });
    bindBtn('btn-share', function () { game.shareBuild(); });
    bindBtn('btn-load-share', function () {
      var input = el('share-input');
      var code = input ? input.value.trim() : '';
      game.loadShare(code);
    });

    function bindSlider(id, fn) {
      var s = el(id);
      if (s) {
        s.addEventListener('input', function () {
          fn(parseFloat(s.value));
        });
      }
    }
    bindSlider('slider-gravity', function (v) { game.setGravity(v); });
    bindSlider('slider-wind', function (v) { game.setWind(v); });
    bindSlider('slider-time', function (v) { game.setTimeScale(v); });
  }

  function wireKeyboard(game) {
    document.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
        return;
      }
      var defs = partDefs();
      var key = e.key;
      var idx = PART_KEYS.indexOf(key);
      if (idx !== -1 && defs[idx]) {
        game.selectPart(defs[idx].id);
        e.preventDefault();
        return;
      }
      if (key === 'g' || key === 'G') { game.selectTool('grab'); }
      else if (key === 'e' || key === 'E') { game.selectTool('erase'); }
      else if (key === ' ') { game.togglePause(); e.preventDefault(); }
      else if (key === 'q' || key === 'Q') { game.quake(); }
      else if (key === 'd' || key === 'D') { game.toggleDrive(); }
      else if (key === 't' || key === 'T') { game.testChallenge(); }
      else if (key === 'Escape') { game.deselect(); }
    });
  }

  function build(game) {
    gameRef = game;
    last = {};
    els = {
      scrap: el('hud-scrap'),
      stars: el('hud-stars'),
      challengeName: el('hud-challenge-name'),
      progressFill: el('hud-progress-fill'),
      progressDetail: el('hud-progress-detail'),
      wind: el('hud-wind'),
      gravity: el('hud-gravity'),
      timeScale: el('hud-time'),
      pauseBtn: el('btn-pause'),
      driveBtn: el('btn-drive'),
      soundBtn: el('btn-sound'),
      panelName: el('challenge-name'),
      panelDesc: el('challenge-desc'),
      panelHint: el('challenge-hint'),
      panelBudget: el('challenge-budget'),
      panelStars: el('challenge-stars')
    };
    buildPartButtons(game, el('part-buttons'));
    buildToolButtons(game, el('tool-buttons'));
    buildChallengeButtons(game, el('challenge-buttons'));
    wireControls(game);
    wireKeyboard(game);
    refreshSaveList(game);
    updateHUD(game);
  }

  function updateHUD(game) {
    if (!game) { return; }
    var ch = game.challenge || null;
    var res = game.challengeResult || null;

    setText(els.scrap, 'Scrap: ' + game.scrap);
    setText(els.stars, 'Stars: ' + (game.totalStars || 0) + ' / 24');
    if (ch) {
      setText(els.challengeName, ch.name || '');
      setText(els.panelName, ch.name || '');
      setText(els.panelDesc, ch.desc || '');
      setText(els.panelHint, ch.hint ? ('Hint: ' + ch.hint) : '');
      setText(els.panelBudget, 'Budget: ' + (ch.budget || 0) + ' scrap');
      setText(els.panelStars, starString((game.stars && game.stars[ch.id]) || 0) + '  (' + ((game.stars && game.stars[ch.id]) || 0) + '/3)');
    }
    var pct = res ? Math.max(0, Math.min(100, (res.progress || 0) * 100)) : 0;
    setWidth(els.progressFill, Math.round(pct));
    setText(els.progressDetail, res ? (res.detail || '') : '');
    var world = game.world;
    if (world) {
      setText(els.wind, 'Wind: ' + Math.round(world.wind || 0));
      setText(els.gravity, 'Gravity: ' + Math.round(world.gravity || 0));
      setText(els.timeScale, 'Time: ' + (world.timeScale || 1).toFixed(2) + 'x');
    }
    if (els.pauseBtn) {
      setText(els.pauseBtn, game.paused ? 'Play' : 'Pause');
      els.pauseBtn.classList.toggle('active', !!game.paused);
    }
    if (els.driveBtn) {
      els.driveBtn.classList.toggle('active', !!game.drive);
    }
    if (els.soundBtn) {
      setText(els.soundBtn, game.muted ? 'Sound: Off' : 'Sound: On');
    }

    // Selected part / tool highlight.
    Object.keys(partButtons).forEach(function (id) {
      partButtons[id].classList.toggle('selected', game.selectedTool === null && game.selectedPart === id);
    });
    Object.keys(toolButtons).forEach(function (id) {
      toolButtons[id].classList.toggle('selected', game.selectedTool === id);
    });
    Object.keys(challengeButtons).forEach(function (id) {
      var btn = challengeButtons[id];
      btn.classList.toggle('selected', game.challengeId === id);
      var stars = (game.stars && game.stars[id]) || 0;
      var starEl = btn.querySelector('.challenge-stars');
      if (starEl) { setText(starEl, starString(stars)); }
    });

    // Slider positions follow the world (in case a challenge resets them).
    if (world) {
      var g = el('slider-gravity');
      if (g && document.activeElement !== g) { g.value = String(world.gravity || 1400); }
      var w = el('slider-wind');
      if (w && document.activeElement !== w) { w.value = String(world.windTarget !== undefined ? world.windTarget : (world.wind || 0)); }
      var t = el('slider-time');
      if (t && document.activeElement !== t) { t.value = String(world.timeScale || 1); }
    }
  }

  window.TumbleUI = {
    build: build,
    updateHUD: updateHUD,
    refreshSaveList: refreshSaveList
  };
})();
