// save.js — named builds in localStorage, best stars per challenge, and
// share codes. A build is just its points and sticks as JSON, small enough
// to fit in one short base64 string, so a player can paste a build into a
// message and a friend can load it.
//
// Every localStorage touch is wrapped in try/catch: in a headless run, a
// private window or a full quota the game keeps working, it just doesn't
// persist. Nothing in this module touches the DOM.

import { serializeBuild, deserializeBuild } from './parts.js';

const SAVE_KEY = 'tumbleworks.saves.v1';
const STARS_KEY = 'tumbleworks.stars.v1';

// Read the whole saves map ({ name: { savedAt, build } }); {} on any error.
export function listSaves() {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function saveBuild(name, world) {
  const all = listSaves();
  all[name] = { savedAt: Date.now(), build: serializeBuild(world) };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

// Rebuild a saved build into a world. Returns how many sticks were added,
// or 0 when the name isn't saved.
export function loadSave(name, world) {
  const all = listSaves();
  const entry = all[name];
  if (!entry) return 0;
  return deserializeBuild(world, entry.build);
}

export function deleteSave(name) {
  const all = listSaves();
  delete all[name];
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable — the in-memory map is already updated.
  }
}

// Best stars per challenge id, e.g. { span: 2, tower: 3 }.
export function getStars() {
  try {
    return JSON.parse(localStorage.getItem(STARS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

// Record a result, keeping only the best score per challenge. Returns the
// full stars map after the update.
export function setStars(challengeId, stars) {
  const all = getStars();
  if (stars > (all[challengeId] ?? 0)) {
    all[challengeId] = stars;
    try {
      localStorage.setItem(STARS_KEY, JSON.stringify(all));
    } catch {
      // Storage full or unavailable — the returned map still holds it.
    }
  }
  return all;
}

// Total stars earned across all 8 challenges; 24 is the max.
export function totalStars() {
  return Object.values(getStars()).reduce((a, b) => a + b, 0);
}

// A build as one URL-safe base64 string: + and / become - and _, padding
// is dropped, so the code survives a paste into any chat box.
export function encodeShare(world) {
  const json = JSON.stringify(serializeBuild(world));
  return btoa(unescape(encodeURIComponent(json)))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

// The reverse of encodeShare. Returns the parsed build object, or null
// when the code is malformed.
export function decodeShare(code) {
  try {
    const b64 = code.replaceAll('-', '+').replaceAll('_', '/');
    const json = decodeURIComponent(escape(atob(b64)));
    return JSON.parse(json);
  } catch {
    return null;
  }
}
