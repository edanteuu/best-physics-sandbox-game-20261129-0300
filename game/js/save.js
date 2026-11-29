// save.js — named builds in localStorage, best challenge stars, and share
// codes: a build is small enough to fit in a short base64 string, so a
// player can paste a build into a message and a friend can load it.

import { serializeBuild, deserializeBuild } from './parts.js';

const SAVE_KEY = 'tumbleworks.saves.v1';
const STARS_KEY = 'tumbleworks.stars.v1';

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

export function loadSave(name, world) {
  const all = listSaves();
  const entry = all[name];
  if (!entry) return 0;
  return deserializeBuild(world, entry.build);
}

export function deleteSave(name) {
  const all = listSaves();
  delete all[name];
  localStorage.setItem(SAVE_KEY, JSON.stringify(all));
}

export function getStars() {
  try {
    return JSON.parse(localStorage.getItem(STARS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function setStars(challengeId, stars) {
  const all = getStars();
  if (stars > (all[challengeId] ?? 0)) {
    all[challengeId] = stars;
    try { localStorage.setItem(STARS_KEY, JSON.stringify(all)); } catch { /* full */ }
  }
  return all;
}

export function totalStars() {
  return Object.values(getStars()).reduce((a, b) => a + b, 0);
}

export function encodeShare(world) {
  const json = JSON.stringify(serializeBuild(world));
  // base64url, safe to paste anywhere.
  return btoa(unescape(encodeURIComponent(json)))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function decodeShare(code) {
  try {
    const b64 = code.replaceAll('-', '+').replaceAll('_', '/');
    const json = decodeURIComponent(escape(atob(b64)));
    return JSON.parse(json);
  } catch {
    return null;
  }
}
