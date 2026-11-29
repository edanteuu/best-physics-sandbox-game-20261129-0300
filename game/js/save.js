(function () {
  'use strict';

  // TumbleSave: named builds in localStorage plus short base64 share codes.
  // A build is an array of parts: {type, x0, y0, x1, y1}. Nothing here
  // touches the network; everything stays on this machine.
  var PREFIX = 'tumbleworks:';
  var INDEX_KEY = 'tumbleworks:index';

  function storageAvailable() {
    try {
      return typeof window.localStorage !== 'undefined' && window.localStorage !== null;
    } catch (e) {
      return false;
    }
  }

  function readIndex() {
    if (!storageAvailable()) { return []; }
    try {
      var raw = window.localStorage.getItem(INDEX_KEY);
      if (!raw) { return []; }
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) { return []; }
      return parsed.filter(function (n) { return typeof n === 'string'; });
    } catch (e) {
      return [];
    }
  }

  function writeIndex(names) {
    if (!storageAvailable()) { return; }
    try { window.localStorage.setItem(INDEX_KEY, JSON.stringify(names)); } catch (e) { /* ignore */ }
  }

  function save(name, parts) {
    if (typeof name !== 'string' || !name) { return false; }
    if (!Array.isArray(parts)) { return false; }
    if (!storageAvailable()) { return false; }
    var clean = parts.map(function (p) {
      return { type: p.type, x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 };
    });
    var record = { name: name, parts: clean, savedAt: new Date().toISOString() };
    try {
      window.localStorage.setItem(PREFIX + name, JSON.stringify(record));
    } catch (e) {
      return false;
    }
    var names = readIndex();
    if (names.indexOf(name) === -1) {
      names.push(name);
      writeIndex(names);
    }
    return true;
  }

  function list() {
    return readIndex();
  }

  function load(name) {
    if (typeof name !== 'string' || !name) { return null; }
    if (!storageAvailable()) { return null; }
    try {
      var raw = window.localStorage.getItem(PREFIX + name);
      if (!raw) { return null; }
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.parts)) { return null; }
      return parsed.parts;
    } catch (e) {
      return null;
    }
  }

  function remove(name) {
    if (typeof name !== 'string' || !name) { return false; }
    if (!storageAvailable()) { return false; }
    try { window.localStorage.removeItem(PREFIX + name); } catch (e) { return false; }
    var names = readIndex();
    var i = names.indexOf(name);
    if (i !== -1) {
      names.splice(i, 1);
      writeIndex(names);
    }
    return true;
  }

  // Short share code: base64 of the URI-encoded JSON, so unicode in part
  // data can never break btoa. decode() never throws.
  function encode(parts) {
    try {
      var json = JSON.stringify(parts || []);
      return window.btoa(window.encodeURIComponent(json));
    } catch (e) {
      return '';
    }
  }

  function decode(code) {
    if (typeof code !== 'string' || !code) { return null; }
    try {
      var json = window.decodeURIComponent(window.atob(code.trim()));
      var parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) { return null; }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  window.TumbleSave = {
    save: save,
    list: list,
    load: load,
    remove: remove,
    encode: encode,
    decode: decode
  };
})();
