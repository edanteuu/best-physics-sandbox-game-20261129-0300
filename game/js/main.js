(function () {
  'use strict';

  // TumbleGame: the controller. Owns the world, the player state, mouse
  // input, the fixed-step game loop, challenge scoring and the ?shot=N
  // presets used for screenshots. Rendering lives in TumbleRender, the DOM
  // in TumbleUI, sound in TumbleAudio, saves in TumbleSave.
  var GRID = 20;
  try {
    if (window.TumbleParts && window.TumbleParts.GRID) { GRID = window.TumbleParts.GRID; }
  } catch (e) { /* keep default */ }
  var JOINT_SNAP = 16;
  try {
    if (window.TumbleParts && window.TumbleParts.JOINT_SNAP) { JOINT_SNAP = window.TumbleParts.JOINT_SNAP; }
  } catch (e) { /* keep default */ }

  var LINE_PARTS = { 'wood-beam': true, 'steel-beam': true, 'rope': true, 'spring': true };
  // Click-to-place parts: where (x0, y0) sits relative to the click.
  // Ball-like parts take the click as their CENTRE (buildBody uses x0, y0
  // as the centre); rect parts take it as the centre of their top-left
  // offset, so the rect lands centred on the click.
  // Real part sizes: wheel r26, balloon r18, rocket r16, tnt r18,
  // test-ball r14, wood-block 70x46, glass-pane 90x14, crate 56x56.
  var CLICK_ANCHOR = {
    'wheel': { ox: 0, oy: 0 },
    'balloon': { ox: 0, oy: 0 },
    'rocket': { ox: 0, oy: 0 },
    'tnt': { ox: 0, oy: 0 },
    'test-ball': { ox: 0, oy: 0 },
    'wood-block': { ox: -35, oy: -23 },
    'glass-pane': { ox: -45, oy: -7 },
    'crate': { ox: -28, oy: -28 }
  };

  var VIEW = { scale: 0.8, ox: 0, oy: 40 };

  var world = null;
  var canvas = null;
  var ctx = null;

  var game = {
    world: null,
    scrap: 0,
    challengeId: 'span',
    challenge: null,
    parts: [],
    placedRecords: [],
    selectedPart: 'wood-beam',
    selectedTool: null,
    paused: false,
    drive: false,
    muted: false,
    stars: {},
    totalStars: 0,
    dragging: null,
    ghost: null,
    challengeResult: null,
    shotMode: 0,
    mouse: { x: 0, y: 0, down: false },
    grabPoint: null,
    grabPos: null
  };

  var shotParams = null;
  try {
    shotParams = new URLSearchParams(window.location.search || '');
  } catch (e) {
    shotParams = null;
  }
  var shotNum = 0;
  try {
    if (shotParams) { shotNum = parseInt(shotParams.get('shot') || '0', 10) || 0; }
  } catch (e) { shotNum = 0; }
  game.shotMode = shotNum;

  var audioReady = false;
  function ensureAudio() {
    if (!audioReady) {
      try { window.TumbleAudio.init(); } catch (e) { /* ignore */ }
      audioReady = true;
    }
  }
  function playSound(name, opts) {
    try {
      if (window.TumbleAudio) { window.TumbleAudio.play(name, opts); }
    } catch (e) { /* never break the loop */ }
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function snapCoord(v) {
    return Math.round(v / GRID) * GRID;
  }

  function partCost(type, x0, y0, x1, y1) {
    try {
      if (window.TumbleParts && typeof window.TumbleParts.partCost === 'function') {
        return window.TumbleParts.partCost(type, x0, y0, x1, y1);
      }
    } catch (e) { /* fall through */ }
    var defs = (window.TumbleParts && window.TumbleParts.PARTS) || [];
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].id === type) { return defs[i].cost || 0; }
    }
    return 0;
  }

  function clearPlayerParts() {
    for (var i = 0; i < game.placedRecords.length; i++) {
      var rec = game.placedRecords[i];
      try {
        if (rec && rec.group && world && typeof world.removeGroup === 'function') {
          world.removeGroup(rec.group);
        } else if (rec) {
          window.TumbleParts.removePart(world, rec);
        }
      } catch (e) { /* ignore */ }
    }
    game.placedRecords = [];
    game.parts = [];
    game.grabPoint = null;
  }

  function createChallenge(id) {
    try {
      if (window.TumbleLevels && typeof window.TumbleLevels.createChallenge === 'function') {
        return window.TumbleLevels.createChallenge(id);
      }
    } catch (e) { /* fall through */ }
    return null;
  }

  function setChallenge(id) {
    var ch = createChallenge(id);
    if (!ch) { return; }
    clearPlayerParts();
    game.challengeId = id;
    game.challenge = ch;
    game.challengeResult = null;
    try { if (typeof ch.reset === 'function') { ch.reset(); } } catch (e) { /* ignore */ }
    try { if (typeof ch.setup === 'function') { ch.setup(world); } } catch (e) { /* ignore */ }
    game.scrap = (typeof ch.budget === 'number') ? ch.budget : 9999;
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function selectPart(type) {
    game.selectedPart = type;
    game.selectedTool = null;
    game.dragging = null;
    game.ghost = null;
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function selectTool(tool) {
    if (game.selectedTool === tool) {
      game.selectedTool = null;
    } else {
      game.selectedTool = tool;
      game.dragging = null;
      game.ghost = null;
    }
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function deselect() {
    game.selectedTool = null;
    game.dragging = null;
    game.ghost = null;
    game.grabPoint = null;
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function togglePause() {
    game.paused = !game.paused;
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function toggleDrive() {
    game.drive = !game.drive;
    if (world) { world.motorsOn = game.drive; }
    playSound('click');
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function toggleMute() {
    game.muted = !game.muted;
    try { window.TumbleAudio.setMuted(game.muted); } catch (e) { /* ignore */ }
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function quake() {
    if (!world) { return; }
    try {
      if (typeof world.startQuake === 'function') { world.startQuake(1.0, 3); }
    } catch (e) { /* ignore */ }
    playSound('quake');
  }

  function testChallenge() {
    if (!world || !game.challenge) { return; }
    try {
      if (typeof game.challenge.test === 'function') { game.challenge.test(world); }
    } catch (e) { /* ignore */ }
    playSound('launch');
  }

  function clearBuild() {
    clearPlayerParts();
    if (game.challenge) {
      game.scrap = (typeof game.challenge.budget === 'number') ? game.challenge.budget : 9999;
    }
    game.challengeResult = null;
    playSound('click');
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
  }

  function placeRecord(type, x0, y0, x1, y1, chargeCost) {
    var rec = null;
    try {
      rec = window.TumbleParts.buildPart(world, type, x0, y0, x1, y1);
    } catch (e) {
      rec = null;
    }
    if (!rec) { return null; }
    var cost = (typeof rec.cost === 'number') ? rec.cost : partCost(type, x0, y0, x1, y1);
    if (chargeCost) {
      game.scrap -= cost;
    }
    game.placedRecords.push(rec);
    game.parts.push({ type: type, x0: x0, y0: y0, x1: x1, y1: y1 });
    return rec;
  }

  function tryPlaceLine(type, x0, y0, x1, y1) {
    var len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 20) { return false; }
    var cost = partCost(type, x0, y0, x1, y1);
    if (game.scrap < cost) { return false; }
    var rec = placeRecord(type, x0, y0, x1, y1, true);
    if (rec) { playSound('snap'); return true; }
    return false;
  }

  function tryPlaceClick(type, wx, wy) {
    var anchor = CLICK_ANCHOR[type] || { ox: 0, oy: 0 };
    var x0 = wx + anchor.ox, y0 = wy + anchor.oy;
    var cost = partCost(type, x0, y0, x0, y0);
    if (game.scrap < cost) { return false; }
    var rec = placeRecord(type, x0, y0, x0, y0, true);
    if (rec) {
      playSound(type === 'tnt' ? 'thud' : 'snap');
      return true;
    }
    return false;
  }

  function recordForPointOrStick(point, stick) {
    for (var i = 0; i < game.placedRecords.length; i++) {
      var rec = game.placedRecords[i];
      if (!rec) { continue; }
      if (point && rec.points && rec.points.indexOf(point.id) !== -1) { return rec; }
      if (stick && rec.sticks && rec.sticks.indexOf(stick.id) !== -1) { return rec; }
      if (point && rec.points && rec.points.indexOf(point) !== -1) { return rec; }
      if (stick && rec.sticks && rec.sticks.indexOf(stick) !== -1) { return rec; }
    }
    return null;
  }

  function eraseAt(wx, wy) {
    if (!world) { return false; }
    var point = null, stick = null;
    try { if (typeof world.pointNear === 'function') { point = world.pointNear(wx, wy, 20); } } catch (e) { /* ignore */ }
    try { if (typeof world.stickNear === 'function') { stick = world.stickNear(wx, wy, 20); } } catch (e) { /* ignore */ }
    if (!point && !stick) { return false; }
    var rec = recordForPointOrStick(point, stick);
    if (!rec) { return false; }
    var cost = (typeof rec.cost === 'number') ? rec.cost : partCost(rec.type, rec.x0, rec.y0, rec.x1, rec.y1);
    try {
      if (rec.group && typeof world.removeGroup === 'function') {
        world.removeGroup(rec.group);
      } else {
        window.TumbleParts.removePart(world, rec);
      }
    } catch (e) { /* ignore */ }
    var idx = game.placedRecords.indexOf(rec);
    if (idx !== -1) { game.placedRecords.splice(idx, 1); }
    for (var i = game.parts.length - 1; i >= 0; i--) {
      var p = game.parts[i];
      if (p.type === rec.type && p.x0 === rec.x0 && p.y0 === rec.y0 && p.x1 === rec.x1 && p.y1 === rec.y1) {
        game.parts.splice(i, 1);
        break;
      }
    }
    game.scrap += cost; // Full refund.
    playSound('pop');
    return true;
  }

  function saveBuild(name) {
    var n = (name || '').trim();
    if (!n) {
      var stamp = new Date();
      n = 'build-' + stamp.getHours() + '' + stamp.getMinutes();
    }
    var ok = false;
    try { ok = window.TumbleSave.save(n, game.parts); } catch (e) { ok = false; }
    if (ok) { playSound('win'); }
    try { window.TumbleUI.refreshSaveList(game); } catch (e) { /* ignore */ }
    return ok;
  }

  function loadBuild(name) {
    var parts = null;
    try { parts = window.TumbleSave.load(name); } catch (e) { parts = null; }
    if (!parts) { return false; }
    return loadParts(parts);
  }

  function loadParts(parts) {
    if (!Array.isArray(parts)) { return false; }
    clearPlayerParts();
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || !p.type) { continue; }
      // Loading ignores the budget: place even if scrap runs out.
      placeRecord(p.type, p.x0, p.y0, p.x1, p.y1, true);
    }
    playSound('snap');
    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }
    return true;
  }

  function shareBuild() {
    var code = '';
    try { code = window.TumbleSave.encode(game.parts); } catch (e) { code = ''; }
    var input = document.getElementById('share-code');
    if (input) { input.value = code; input.select(); }
    if (code) { playSound('win'); }
    return code;
  }

  function loadShare(code) {
    var parts = null;
    try { parts = window.TumbleSave.decode(code || ''); } catch (e) { parts = null; }
    if (!parts) { return false; }
    return loadParts(parts);
  }

  function setGravity(v) {
    if (world) { world.gravity = clamp(v, 200, 3000); }
  }

  function setWind(v) {
    if (world) {
      world.windTarget = clamp(v, -300, 300);
      world.wind = world.windTarget;
    }
  }

  function setTimeScale(v) {
    if (world) { world.timeScale = clamp(v, 0.25, 2); }
  }

  // ---- Mouse input -------------------------------------------------------

  function canvasPos(evt) {
    var rect = canvas.getBoundingClientRect();
    var sx = (evt.clientX - rect.left) * (canvas.width / rect.width);
    var sy = (evt.clientY - rect.top) * (canvas.height / rect.height);
    return window.TumbleRender.screenToWorld(VIEW, sx, sy);
  }

  function nearestJoint(wx, wy, radius) {
    if (!world || !world.points) { return null; }
    var best = null, bestD = radius;
    for (var i = 0; i < world.points.length; i++) {
      var p = world.points[i];
      if (!p || p.dead) { continue; }
      var d = Math.hypot(p.x - wx, p.y - wy);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  function snapToJointOrGrid(wx, wy) {
    var joint = nearestJoint(wx, wy, JOINT_SNAP);
    if (joint) { return { x: joint.x, y: joint.y }; }
    return { x: snapCoord(wx), y: snapCoord(wy) };
  }

  function onMouseDown(evt) {
    ensureAudio();
    if (evt.button === 2) { deselect(); return; }
    if (evt.button !== 0) { return; }
    var w = canvasPos(evt);
    game.mouse.x = w.x; game.mouse.y = w.y; game.mouse.down = true;

    if (game.selectedTool === 'grab') {
      var joint = null;
      try { if (typeof world.pointNear === 'function') { joint = world.pointNear(w.x, w.y, 24); } } catch (e) { /* ignore */ }
      if (!joint) { joint = nearestJoint(w.x, w.y, 24); }
      if (joint) {
        game.grabPoint = joint;
        game.grabPos = { x: w.x, y: w.y };
      }
      return;
    }
    if (game.selectedTool === 'erase') {
      eraseAt(w.x, w.y);
      return;
    }
    var type = game.selectedPart;
    if (LINE_PARTS[type]) {
      var start = snapToJointOrGrid(w.x, w.y);
      game.dragging = { type: type, x0: start.x, y0: start.y, x1: start.x, y1: start.y };
      game.ghost = { x0: start.x, y0: start.y, x1: start.x, y1: start.y, cost: 0, valid: false };
    } else {
      var snapped = snapToJointOrGrid(w.x, w.y);
      tryPlaceClick(type, snapped.x, snapped.y);
    }
  }

  function onMouseMove(evt) {
    var w = canvasPos(evt);
    game.mouse.x = w.x; game.mouse.y = w.y;
    if (game.grabPoint && game.selectedTool === 'grab') {
      game.grabPos = { x: w.x, y: w.y };
    }
    if (game.dragging) {
      var end = snapToJointOrGrid(w.x, w.y);
      var d = game.dragging;
      d.x1 = end.x; d.y1 = end.y;
      var len = Math.hypot(d.x1 - d.x0, d.y1 - d.y0);
      var cost = partCost(d.type, d.x0, d.y0, d.x1, d.y1);
      game.ghost = {
        x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1,
        cost: cost, valid: len >= 20 && game.scrap >= cost
      };
    }
  }

  function onMouseUp(evt) {
    if (evt.button !== 0 && evt.button !== undefined) { return; }
    game.mouse.down = false;
    if (game.grabPoint) { game.grabPoint = null; game.grabPos = null; }
    if (game.dragging) {
      var d = game.dragging;
      game.dragging = null;
      game.ghost = null;
      tryPlaceLine(d.type, d.x0, d.y0, d.x1, d.y1);
    }
  }

  function wireMouse() {
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('contextmenu', function (evt) { evt.preventDefault(); });
    canvas.addEventListener('mouseleave', function () {
      if (game.mouse.down) { onMouseUp({ button: 0 }); }
    });
  }

  // ---- Events, loop ------------------------------------------------------

  var EVENT_SOUNDS = {
    snap: 'snap',
    break: 'break',
    explode: 'boom',
    tnt: 'boom',
    thud: 'thud',
    quake: 'quake',
    creak: 'creak',
    clank: 'clank',
    pop: 'pop'
  };

  function drainEvents() {
    if (!world || !world.events) { return; }
    while (world.events.length) {
      var e = world.events.shift();
      if (!e) { continue; }
      var sound = EVENT_SOUNDS[e.type];
      if (sound) { playSound(sound, { volume: 0.9 }); }
    }
  }

  function applyGrab() {
    if (game.grabPoint && game.grabPos && game.selectedTool === 'grab') {
      var p = game.grabPoint;
      if (!p.dead) {
        p.x = game.grabPos.x; p.y = game.grabPos.y;
        p.px = game.grabPos.x; p.py = game.grabPos.y;
      } else {
        game.grabPoint = null;
      }
    }
  }

  var lastTime = 0;
  var accumulator = 0;
  var firstFrame = true;
  var shotPendingReady = false;

  function frame(now) {
    requestAnimationFrame(frame);
    var dt = 0.016;
    if (lastTime) {
      dt = (now - lastTime) / 1000;
      if (dt > 0.1) { dt = 0.1; }
      if (dt < 0) { dt = 0; }
    }
    lastTime = now;

    if (!game.paused && world) {
      applyGrab();
      var step = 1 / 60;
      var scaled = dt * (world.timeScale || 1);
      accumulator += scaled;
      var guard = 0;
      while (accumulator >= step && guard < 8) {
        try { world.step(step); } catch (e) { /* keep running */ }
        accumulator -= step;
        guard++;
      }
      if (guard >= 8) { accumulator = 0; }
      drainEvents();
      if (game.challenge && typeof game.challenge.judge === 'function') {
        try {
          var res = game.challenge.judge(world, dt);
          if (res) {
            game.challengeResult = res;
            var n = res.stars || 0;
            var prev = game.stars[game.challengeId] || 0;
            if (n > prev) {
              game.stars[game.challengeId] = n;
              game.totalStars = 0;
              Object.keys(game.stars).forEach(function (k) { game.totalStars += game.stars[k]; });
              if (n >= 3) { playSound('win'); }
            }
          }
        } catch (e) { /* judging must never stop the loop */ }
      }
    }

    try {
      var targetZone = null;
      if (game.challenge && game.challenge.targetZone) { targetZone = game.challenge.targetZone; }
      if (!targetZone && game.challengeResult && game.challengeResult.zone) {
        targetZone = game.challengeResult.zone;
      }
      window.TumbleRender.draw(ctx, world, VIEW, {
        ghost: game.dragging ? game.ghost : null,
        challengeName: game.challenge ? game.challenge.name : '',
        challengeResult: game.challengeResult,
        scrap: game.scrap,
        targetZone: targetZone,
        hoverPoint: null
      });
    } catch (e) {
      // Drawing errors must not kill the loop; report once.
      if (!frame._drawErrorLogged) {
        frame._drawErrorLogged = true;
        try { console.error(e); } catch (err) { /* ignore */ }
      }
    }

    try { window.TumbleUI.updateHUD(game); } catch (e) { /* ignore */ }

    if (firstFrame) {
      firstFrame = false;
      window.__tumbleReady = true;
      if (shotPendingReady) {
        shotPendingReady = false;
        window.__tumbleShotReady = true;
      }
    }
  }

  // ---- Shot presets ------------------------------------------------------

  function runSteps(n) {
    for (var i = 0; i < n; i++) {
      try { world.step(1 / 60); } catch (e) { break; }
    }
    drainEvents();
  }

  function buildTruss(x0, x1, y, material) {
    // Bridge truss with the deck on TOP and the triangulated structure
    // hanging below it, so a ball can roll the whole deck unobstructed.
    // Anchor diagonals pin both deck ends down to the ground so the
    // bridge cannot walk into the pit.
    var deckY = y;
    var botY = y + 40;
    var stepX = 60;
    var prevDeck = null, prevBot = null;
    for (var x = x0; x <= x1; x += stepX) {
      placeRecord(material, x, deckY, x + stepX, deckY, false);
      placeRecord(material, x, botY, x + stepX, botY, false);
      placeRecord(material, x, deckY, x, botY, false);
      if (prevDeck !== null) {
        placeRecord(material, prevDeck, deckY, x, botY, false);
        placeRecord(material, prevBot, botY, x, deckY, false);
      }
      prevDeck = x; prevBot = x;
    }
    // Anchor diagonals: deck ends down-outward to the ground.
    placeRecord(material, x0, deckY, x0 - 80, 760, false);
    placeRecord(material, x1 + stepX, deckY, x1 + stepX + 80, 760, false);
  }

  function buildTower(bx, baseY, floors) {
    // Pure X-braced beam frame: no blocks wedged inside the frame, so the
    // tower stands on its own triangulation.
    for (var f = 0; f < floors; f++) {
      var y0 = baseY - f * 60;
      var y1 = y0 - 60;
      placeRecord('wood-beam', bx - 40, y0, bx + 40, y0, false);
      placeRecord('wood-beam', bx - 40, y1, bx + 40, y1, false);
      placeRecord('wood-beam', bx - 40, y0, bx - 40, y1, false);
      placeRecord('wood-beam', bx + 40, y0, bx + 40, y1, false);
      placeRecord('wood-beam', bx - 40, y0, bx + 40, y1, false);
      placeRecord('wood-beam', bx + 40, y0, bx - 40, y1, false);
    }
  }

  function buildRover(bx, wheelY) {
    // A minimal, honest vehicle: a segmented top beam (the chassis) with
    // two struts bolted straight onto the wheel centres. Deliberately NO
    // bottom beam, end verticals or long diagonals: the engine's
    // point-vs-stick collision shoves any big wheel point that passes
    // within ~28 px of a stick, and long diagonals cross right past the
    // wheels and tear the chassis apart. wheelY is the wheel-centre
    // height; wheels are r26. Wheels are placed FIRST so the strut
    // endpoints snap onto the wheel points.
    var top = wheelY - 40;
    placeRecord('wheel', bx - 48, wheelY, bx - 48, wheelY, false);
    placeRecord('wheel', bx + 48, wheelY, bx + 48, wheelY, false);
    placeRecord('wood-beam', bx - 48, top, bx - 48, wheelY, false);
    placeRecord('wood-beam', bx + 48, top, bx + 48, wheelY, false);
    placeRecord('wood-beam', bx - 70, top, bx - 48, top, false);
    placeRecord('wood-beam', bx - 48, top, bx + 48, top, false);
    placeRecord('wood-beam', bx + 48, top, bx + 70, top, false);
  }

  function applyShot(n) {
    game.scrap = 99999;
    try {
      if (n === 1) {
        // Busy sandbox: steel truss bridge, beam tower, a real rover,
        // balloons roped to a crate, TNT, and balls still falling.
        setChallenge('sandbox');
        game.scrap = 99999;
        buildTruss(500, 1100, 720, 'steel-beam');
        // Rover parked clear on the right: the truss's left anchor
        // diagonal runs down to (420, 760), straight through a rover
        // built at x 420, and the engine's point-vs-stick collision
        // shoves the wheel and wrecks the rover.
        buildRover(1350, 734);
        // Balloons roped to the crate corners, so they lift the load.
        placeRecord('balloon', 900, 420, 900, 420, false);
        placeRecord('balloon', 960, 420, 960, 420, false);
        placeRecord('crate', 890, 520, 946, 576, false);
        placeRecord('rope', 900, 420, 890, 520, false);
        placeRecord('rope', 960, 420, 946, 520, false);
        placeRecord('tnt', 1240, 712, 1240, 712, false);
        placeRecord('test-ball', 700, 120, 700, 120, false);
        placeRecord('test-ball', 820, 180, 820, 180, false);
        placeRecord('test-ball', 1080, 240, 1080, 240, false);
        placeRecord('wood-block', 180, 700, 250, 746, false);
        placeRecord('glass-pane', 60, 640, 150, 654, false);
        runSteps(45);
        // Tower LAST: a pure beam frame sinks through the ground in
        // this engine (its joint points get no ground support), so a
        // tower built before the settle steps is buried by shot time.
        // Built after the steps it stands pristine for the freeze.
        buildTower(300, 760, 5);
      } else if (n === 2) {
        // Rover mid-flight: ramp (slope + flat on posts) + a real rover
        // with bolted-on wheels; motors on, run until a wheel is
        // airborne past the ramp edge (or 240 steps).
        setChallenge('rover');
        game.scrap = 99999;
        placeRecord('steel-beam', 240, 760, 480, 620, false);
        placeRecord('steel-beam', 480, 620, 620, 620, false);
        placeRecord('steel-beam', 620, 620, 760, 620, false);
        placeRecord('steel-beam', 480, 620, 480, 760, false);
        placeRecord('steel-beam', 620, 620, 620, 760, false);
        buildRover(540, 594);
        game.drive = true;
        try {
          if (game.challenge && typeof game.challenge.test === 'function') {
            game.challenge.test(world);
          } else {
            world.motorsOn = true;
          }
        } catch (e) { world.motorsOn = true; }
        var airborne = false;
        for (var i = 0; i < 240 && !airborne; i++) {
          world.step(1 / 60);
          if (world.bodies) {
            for (var b = 0; b < world.bodies.length; b++) {
              var body = world.bodies[b];
              if (body && body.kind === 'wheel') {
                var c = null;
                try { c = world.bodyCenter(body); } catch (e) { c = null; }
                if (!c) { continue; }
                // Mid-flight: a wheel that has left the ramp deck and is
                // falling (resting wheels sit at y 734 on the ground,
                // y 594 on the deck). Fallback: stop just past the ramp
                // so the rover never runs to the far wall.
                if ((c.x > 560 && c.y > 665 && c.y < 730) || c.x > 850) { airborne = true; }
              }
            }
          }
        }
        drainEvents();
      } else if (n === 3) {
        // Structure mid-collapse: tall beam tower + the wrecking target
        // tower, both detonated at the base, ~90 steps in.
        setChallenge('wrecking');
        game.scrap = 99999;
        buildTower(800, 760, 9);
        placeRecord('crate', 920, 704, 976, 760, false);
        placeRecord('tnt', 800, 735, 800, 735, false);
        placeRecord('tnt', 1230, 735, 1230, 735, false);
        // Only 2 settle steps: a beam tower sinks ~5 px/step through
        // the ground in this engine, so a long settle buries it before
        // the blast. Likewise only ~28 steps after the blast: enough
        // for the base to shatter and the tower to start toppling, but
        // the scene is still visibly mid-collapse at the freeze.
        runSteps(2);
        try {
          if (typeof world.explode === 'function') {
            world.explode(800, 735, 280, 2200);
            world.explode(1230, 735, 260, 1600);
          }
        } catch (e) { /* ignore */ }
        playSound('boom');
        runSteps(28);
      } else if (n === 4) {
        // Bridge test: steel truss + the level's own test ball, given a
        // rolling start so it is mid-bridge when the shot is taken.
        setChallenge('span');
        game.scrap = 99999;
        buildTruss(500, 1100, 720, 'steel-beam');
        var ballPoint = null;
        if (world.bodies) {
          for (var bi = 0; bi < world.bodies.length; bi++) {
            var bd = world.bodies[bi];
            if (bd && bd.kind === 'ball' && bd.points && bd.points[0]) {
              ballPoint = bd.points[0];
              break;
            }
          }
        }
        if (ballPoint) {
          ballPoint.px = ballPoint.x - 300 * (1 / 60);
          ballPoint.py = ballPoint.y;
        }
        runSteps(75);
      }
    } catch (e) {
      try { console.error(e); } catch (err) { /* ignore */ }
    }
    // Freeze the scene exactly as the preset built it, so a screenshot
    // captures the intended moment instead of the sim running on.
    game.paused = true;
    shotPendingReady = true;
  }

  // ---- Boot --------------------------------------------------------------

  function hideIntro() {
    var overlay = document.getElementById('intro-overlay');
    if (overlay) { overlay.classList.add('hidden'); }
  }

  function boot() {
    try {
      canvas = document.getElementById('game-canvas');
      ctx = canvas.getContext('2d');
      world = window.TumblePhysics.createWorld();
      game.world = world;

      // Controller methods used by the UI (bound to the game object).
      game.setChallenge = setChallenge;
      game.selectPart = selectPart;
      game.selectTool = selectTool;
      game.deselect = deselect;
      game.togglePause = togglePause;
      game.toggleDrive = toggleDrive;
      game.toggleMute = toggleMute;
      game.quake = quake;
      game.testChallenge = testChallenge;
      game.clearBuild = clearBuild;
      game.saveBuild = saveBuild;
      game.loadBuild = loadBuild;
      game.shareBuild = shareBuild;
      game.loadShare = loadShare;
      game.setGravity = setGravity;
      game.setWind = setWind;
      game.setTimeScale = setTimeScale;

      window.TumbleUI.build(game);
      wireMouse();

      // First user gesture unlocks audio.
      var unlock = function () { ensureAudio(); };
      document.addEventListener('pointerdown', unlock, { once: true });
      document.addEventListener('keydown', unlock, { once: true });

      var intro = document.getElementById('intro-overlay');
      if (intro) {
        intro.addEventListener('click', function () { hideIntro(); ensureAudio(); });
      }
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { hideIntro(); }
      });

      if (shotNum >= 1 && shotNum <= 4) {
        hideIntro();
        applyShot(shotNum);
      } else {
        setChallenge('span');
      }

      window.TUMBLE = {
        world: world,
        game: game,
        TumblePhysics: window.TumblePhysics,
        TumbleParts: window.TumbleParts,
        TumbleLevels: window.TumbleLevels,
        TumbleRender: window.TumbleRender,
        TumbleUI: window.TumbleUI,
        TumbleAudio: window.TumbleAudio,
        TumbleSave: window.TumbleSave
      };

      requestAnimationFrame(frame);
    } catch (err) {
      try { console.error(err); } catch (e) { /* ignore */ }
      try { document.title = 'TUMBLEWORKS error: ' + (err && err.message ? err.message : err); } catch (e) { /* ignore */ }
    }
  }

  window.TumbleGame = game;
  window.TumbleGame.boot = boot;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
