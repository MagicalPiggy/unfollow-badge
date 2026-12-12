(function () {
  "use strict";

  var Pig = globalThis.PigCore;
  if (!Pig) return;

  var SOURCE = Pig.MESSAGE_SOURCE;
  var cache = new Map();
  var negativeUntil = new Map();
  var inflight = new Set();
  var lookupQueue = new Set();
  var pendingLookups = new Map();
  var attempts = new Map();
  var viewer = "";
  var storedViewer = "";
  var viewerConfirmed = false;
  var apiPaused = false;
  var backoffUntil = 0;
  var lookupTimer = null;
  var scanTimer = null;
  var saveTimer = null;
  var seq = 0;
  var whoamiTries = 0;
  var NEGATIVE_MS = 10 * 60 * 1000;
  var STORAGE_KEY = "pigUnfollowV1";

  function keyOf(name) {
    return String(name || "").toLowerCase();
  }

  function freshOf(name) {
    return Pig.freshFollowing(cache.get(keyOf(name)), Date.now(), Pig.FRESH_MS);
  }

  function remember(name, following) {
    if (!Pig.isHandle(name) || typeof following !== "boolean") return;
    var key = keyOf(name);
    var now = Date.now();
    var prev = cache.get(key);
    negativeUntil.delete(key);
    if (prev && prev.following === following && now - prev.at < 60000) return;
    cache.set(key, { following: following, at: now });
    attempts.delete(key);
    saveSoon();
  }

  function confirmViewer(name) {
    if (!Pig.isHandle(name)) return;
    if (viewerConfirmed && keyOf(viewer) === keyOf(name)) return;
    var previous = viewerConfirmed ? viewer : storedViewer;
    if (previous && keyOf(previous) !== keyOf(name)) {
      cache.clear();
      negativeUntil.clear();
      attempts.clear();
    }
    viewer = name;
    viewerConfirmed = true;
    saveSoon();
    scheduleScan();
  }

  function shouldQueue(name) {
    var key = keyOf(name);
    if (!Pig.isHandle(name)) return false;
    if (viewer && key === keyOf(viewer)) return false;
    if (freshOf(name) !== undefined) return false;
    if ((negativeUntil.get(key) || 0) > Date.now()) return false;
    if (inflight.has(key)) return false;
    if ((attempts.get(key) || 0) >= 2) return false;
    return true;
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(scan, 80);
  }

  function scan() {
    scanTimer = null;
    if (!document.documentElement) return;
    var domViewer = Pig.viewerFromDom(document);
    if (domViewer) confirmViewer(domViewer);
    var nodes = Pig.collectAccounts(document);
    var need = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var name = Pig.screenNameFrom(el);
      var dom = name ? Pig.followStateFromCard(el, name) : undefined;
      if (typeof dom === "boolean") remember(name, dom);
      var decision = Pig.decide({
        screenName: name,
        viewer: viewer,
        viewerConfirmed: viewerConfirmed,
        domFollowing: dom,
        cachedFollowing: name ? freshOf(name) : undefined
      });
      Pig.syncBadge(el, decision === "show");
      if (name && decision !== "show" && dom === undefined && freshOf(name) === undefined && shouldQueue(name)) {
        need.push(name);
      }
    }
    if (need.length && !apiPaused) queueLookup(need);
    reportStatus(nodes.length);
  }

  function reportStatus(accountCount) {
    if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
    var labels = document.querySelectorAll("." + Pig.LABEL_CLASS).length;
    try {
      chrome.storage.local.set({
        pigUnfollowStatus: {
          at: Date.now(),
          url: location.href,
          viewer: viewer || "",
          viewerConfirmed: !!viewerConfirmed,
          accounts: accountCount || 0,
          labels: labels,
          loggedInGuess: !!readLoggedInCookie()
        }
      });
    } catch (error) {}
  }

  function readLoggedInCookie() {
    try {
      return /(?:^|; )(?:auth_token|twid)=/.test(document.cookie);
    } catch (error) {
      return false;
    }
  }

  function queueLookup(names) {
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      if (!shouldQueue(name)) continue;
      lookupQueue.add(name);
      inflight.add(keyOf(name));
    }
    if (!lookupQueue.size || lookupTimer) return;
    lookupTimer = setTimeout(flushLookup, 400);
  }

  function flushLookup() {
    lookupTimer = null;
    if (apiPaused) return;
    if (Date.now() < backoffUntil) {
      lookupTimer = setTimeout(flushLookup, Math.max(250, backoffUntil - Date.now()));
      return;
    }
    var names = Array.from(lookupQueue).slice(0, 100);
    for (var i = 0; i < names.length; i++) lookupQueue.delete(names[i]);
    if (!names.length) return;
    var id = String(++seq);
    pendingLookups.set(id, names);
    for (var n = 0; n < names.length; n++) {
      var attemptKey = keyOf(names[n]);
      attempts.set(attemptKey, (attempts.get(attemptKey) || 0) + 1);
    }
    window.postMessage(
      { source: SOURCE, type: "lookup-request", id: id, names: names },
      window.location.origin
    );
    setTimeout(function () {
      if (!pendingLookups.has(id)) return;
      pendingLookups.delete(id);
      for (var j = 0; j < names.length; j++) inflight.delete(keyOf(names[j]));
      scheduleScan();
    }, 5000);
    if (lookupQueue.size) lookupTimer = setTimeout(flushLookup, 1200);
  }

  function onLookupResult(data) {
    var names = pendingLookups.get(String(data.id)) || [];
    pendingLookups.delete(String(data.id));
    for (var i = 0; i < names.length; i++) inflight.delete(keyOf(names[i]));
    if (!data.ok) {
      if (data.status === 429) backoffUntil = Date.now() + 60000;
      if (data.status === 401 || data.status === 403 || data.status === 404) apiPaused = true;
      scheduleScan();
      return;
    }
    var states = Pig.statesFromLookup(data.rows);
    var seen = {};
    for (var s = 0; s < states.length; s++) {
      seen[keyOf(states[s].screen_name)] = true;
      remember(states[s].screen_name, states[s].following);
    }
    for (var n = 0; n < names.length; n++) {
      var missing = keyOf(names[n]);
      if (!seen[missing]) negativeUntil.set(missing, Date.now() + NEGATIVE_MS);
    }
    scheduleScan();
  }

  function onMessage(event) {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    var data = event.data;
    if (!data || data.source !== SOURCE) return;
    if (data.type === "follow-states" && Array.isArray(data.users)) {
      for (var i = 0; i < data.users.length; i++) {
        var user = data.users[i];
        if (!user) continue;
        remember(user.screen_name, user.following);
      }
      scheduleScan();
    } else if (data.type === "lookup-result") {
      onLookupResult(data);
    } else if (data.type === "whoami-result" && data.screen_name) {
      confirmViewer(data.screen_name);
    }
  }

  function saveSoon() {
    if (!viewerConfirmed || !globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 400);
  }

  function saveNow() {
    if (!viewerConfirmed || !chrome.storage || !chrome.storage.local) return;
    var rows = Array.from(cache.entries());
    rows.sort(function (a, b) {
      return b[1].at - a[1].at;
    });
    var users = {};
    for (var i = 0; i < rows.length && i < 4000; i++) {
      users[rows[i][0]] = { following: rows[i][1].following, at: rows[i][1].at };
    }
    var payload = {};
    payload[STORAGE_KEY] = { viewer: viewer, users: users };
    try {
      chrome.storage.local.set(payload);
    } catch (error) {}
  }

  function loadStored() {
    if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
    try {
      chrome.storage.local.get(STORAGE_KEY).then(function (obj) {
        var data = obj && obj[STORAGE_KEY];
        if (!data || typeof data !== "object") return;
        storedViewer = typeof data.viewer === "string" ? data.viewer : "";
        var users = data.users || {};
        Object.keys(users).forEach(function (key) {
          var row = users[key];
          if (!row || typeof row.following !== "boolean" || typeof row.at !== "number") return;
          cache.set(String(key).toLowerCase(), { following: row.following, at: row.at });
        });
        scheduleScan();
      }).catch(function () {});
    } catch (error) {}
  }

  function requestWhoami() {
    if (viewerConfirmed || whoamiTries >= 3) return;
    whoamiTries++;
    window.postMessage({ source: SOURCE, type: "whoami-request", id: "who-" + whoamiTries }, window.location.origin);
  }

  function boot() {
    if (!document.documentElement) {
      document.addEventListener("readystatechange", boot, { once: true });
      return;
    }
    window.addEventListener("message", onMessage);
    var observer = new MutationObserver(function () {
      scheduleScan();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
    loadStored();
    scheduleScan();
    setInterval(scheduleScan, 2000);
    setTimeout(requestWhoami, 1200);
    setTimeout(requestWhoami, 3500);
    setTimeout(requestWhoami, 8000);
  }

  boot();
})();
