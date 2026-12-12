(function (root) {
  "use strict";

  var HANDLE = /^[A-Za-z0-9_]{1,15}$/;
  var RESERVED = {
    about: 1,
    account: 1,
    blog: 1,
    bookmarks: 1,
    careers: 1,
    communities: 1,
    compose: 1,
    connect: 1,
    display: 1,
    download: 1,
    explore: 1,
    followers: 1,
    following: 1,
    hashtag: 1,
    help: 1,
    home: 1,
    i: 1,
    intent: 1,
    jobs: 1,
    lists: 1,
    login: 1,
    logout: 1,
    messages: 1,
    moments: 1,
    notifications: 1,
    oauth: 1,
    premium: 1,
    privacy: 1,
    search: 1,
    settings: 1,
    share: 1,
    signup: 1,
    spaces: 1,
    topics: 1,
    tos: 1,
    welcome: 1
  };

  var SKIP_KEYS = {
    relationship_counts: 1,
    extended_entities: 1,
    entities: 1,
    profile_bio: 1,
    description: 1
  };

  var LABEL_CLASS = "pig-unfollow-label";
  var LABEL_TEXT = "未关注";
  var FRESH_MS = 20 * 60 * 1000;

  function isHandle(name) {
    return typeof name === "string" && HANDLE.test(name) && !RESERVED[name.toLowerCase()];
  }

  function cleanText(value) {
    return String(value || "").replace(/[\u200b\u200c\u200d\ufeff]/g, "").replace(/\s+/g, "");
  }

  function handleFromHref(href) {
    if (!href) return "";
    var path = String(href).replace(/^https?:\/\/(?:x|twitter)\.com/i, "");
    var match = path.match(/^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/);
    if (match && isHandle(match[1])) return match[1];
    return "";
  }

  function findHandleLink(el) {
    if (!el || !el.querySelectorAll) return null;
    var links = el.querySelectorAll("a[href]");
    var fallback = null;
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      if (link.closest && link.closest('[data-testid="tweetText"]')) continue;
      var text = cleanText(link.textContent);
      var match = text.match(/^@([A-Za-z0-9_]{1,15})$/);
      if (match && isHandle(match[1])) return link;
      if (!fallback) {
        var fromHref = handleFromHref(link.getAttribute("href"));
        if (fromHref) fallback = link;
      }
    }
    return fallback;
  }

  function screenNameFrom(el) {
    if (!el) return null;
    var link = findHandleLink(el);
    if (link) {
      var text = cleanText(link.textContent);
      var match = text.match(/^@([A-Za-z0-9_]{1,15})$/);
      if (match && isHandle(match[1])) return match[1];
      var fromHref = handleFromHref(link.getAttribute("href"));
      if (fromHref) return fromHref;
    }
    if (el.querySelectorAll) {
      var avatars = el.querySelectorAll('[data-testid^="UserAvatar-Container-"]');
      for (var i = 0; i < avatars.length; i++) {
        var id = avatars[i].getAttribute("data-testid") || "";
        var name = id.slice("UserAvatar-Container-".length);
        if (isHandle(name)) return name;
      }
    }
    return null;
  }

  function viewerFromDom(doc) {
    if (!doc || !doc.querySelector) return "";
    var link = doc.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (link) {
      var fromHref = handleFromHref(link.getAttribute("href"));
      if (fromHref) return fromHref;
    }
    var button = doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (button) {
      var aria = button.getAttribute("aria-label") || "";
      var match = aria.match(/@([A-Za-z0-9_]{1,15})\b/);
      if (match && isHandle(match[1])) return match[1];
    }
    var labeled = doc.querySelectorAll('a[href], button[aria-label], a[aria-label]');
    for (var i = 0; i < labeled.length; i++) {
      var node = labeled[i];
      var label = node.getAttribute("aria-label") || "";
      if (!/profile|个人资料|個人資料|プロフィール/i.test(label)) continue;
      var fromHref = handleFromHref(node.getAttribute("href"));
      if (fromHref) return fromHref;
      var fromLabel = label.match(/@([A-Za-z0-9_]{1,15})\b/);
      if (fromLabel && isHandle(fromLabel[1])) return fromLabel[1];
    }
    return "";
  }

  function findMetaRow(el) {
    if (!el || !el.querySelector) return el;
    if (el.classList && el.classList.contains("x-middot-group")) return el;
    var time = el.querySelector("time, a[id$='-time']");
    var handle = findHandleLink(el);
    var target = time || handle;
    if (!target) return el;
    var node = target;
    while (node && node.parentElement && node.parentElement !== el) {
      var parent = node.parentElement;
      if (parent.children && parent.children.length >= 2) return parent;
      node = parent;
    }
    return el;
  }

  function collectAccounts(root) {
    if (!root || !root.querySelectorAll) return [];
    var nodes = root.querySelectorAll(
      '[data-testid="User-Name"], [data-testid="UserName"], [data-testid="UserCell"]'
    );
    var list = [];
    var seen = [];
    function add(el) {
      if (!el || seen.indexOf(el) !== -1) return;
      seen.push(el);
      list.push(el);
    }
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.closest && el.closest('[data-testid="tweetText"]')) continue;
      var id = el.getAttribute("data-testid");
      if (
        id === "UserCell" &&
        el.querySelector('[data-testid="User-Name"], [data-testid="UserName"]')
      ) {
        continue;
      }
      add(el);
    }
    var groups = root.querySelectorAll(".x-middot-group");
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      if (group.closest && group.closest('[data-testid="tweetText"]')) continue;
      if (!screenNameFrom(group)) continue;
      add(group);
    }
    var authors = root.querySelectorAll('[id$="-author"]');
    for (var a = 0; a < authors.length; a++) {
      var author = authors[a];
      if (author.closest && author.closest(".x-middot-group")) continue;
      if (!screenNameFrom(author)) continue;
      var host = author.closest("article") || author;
      add(host);
    }
    return list;
  }

  function classifyFollowAria(aria) {
    if (!aria) return undefined;
    var text = String(aria).replace(/\s+/g, " ").trim();
    if (!text) return undefined;
    if (/^(关注了你|Follows you)\b/i.test(text)) return undefined;
    if (/取消关注|正在关注|已关注/.test(text)) return true;
    if (/\bUnfollow\b/i.test(text) || /\bFollowing\b/i.test(text)) return true;
    if (/\bPending\b/i.test(text) || /已请求|请求关注/.test(text)) return false;
    if (/\bFollow\b/i.test(text)) return false;
    if (/(^|\s)关注(\s|@|$)/.test(text)) return false;
    return undefined;
  }

  function stateFromTestId(testId) {
    if (!testId) return undefined;
    var low = String(testId).toLowerCase();
    if (low === "userfollowindicator" || low === "topicfollow") return undefined;
    if (/-unfollow$/i.test(low)) return true;
    if (/-follow$/i.test(low)) return false;
    return undefined;
  }

  function buttonOwnsHandle(button, handle) {
    var testId = (button.getAttribute("data-testid") || "").toLowerCase();
    var label = (
      (button.getAttribute("aria-label") || "") +
      " " +
      (button.textContent || "")
    ).toLowerCase();
    return (
      testId.indexOf(handle + "-follow") === 0 ||
      testId.indexOf(handle + "-unfollow") === 0 ||
      label.indexOf("@" + handle) !== -1
    );
  }

  function followStateFromCard(el, screenName) {
    if (!el || !screenName || !el.closest) return undefined;
    var card = el.closest("article") || el.closest('[data-testid="UserCell"]') || el;
    var headers = card.querySelectorAll(
      '[data-testid="User-Name"], [data-testid="UserName"], [data-testid="UserCell"]'
    );
    var headerCount = 0;
    for (var i = 0; i < headers.length; i++) {
      var id = headers[i].getAttribute("data-testid");
      if (
        id === "UserCell" &&
        headers[i].querySelector('[data-testid="User-Name"], [data-testid="UserName"]')
      ) {
        continue;
      }
      headerCount++;
    }
    var multiple = headerCount > 1;
    var handle = String(screenName).toLowerCase();
    var buttons = card.querySelectorAll('button, [role="button"]');
    var found;
    for (var b = 0; b < buttons.length; b++) {
      var button = buttons[b];
      if (button.closest('[data-testid="tweetText"]')) continue;
      if (button.classList && button.classList.contains(LABEL_CLASS)) continue;
      var testId = button.getAttribute("data-testid") || "";
      var fromId = stateFromTestId(testId);
      var aria = button.getAttribute("aria-label") || "";
      var fromAria = classifyFollowAria(aria);
      if (fromAria === undefined && !aria) {
        var raw = (button.textContent || "").trim();
        if (raw.length <= 16) fromAria = classifyFollowAria(raw);
      }
      var state = fromId !== undefined ? fromId : fromAria;
      if (state === undefined) continue;
      if (multiple && !buttonOwnsHandle(button, handle)) continue;
      found = state;
    }
    return found;
  }

  function screenNameOfUserNode(node) {
    var name = null;
    if (node.core && typeof node.core.screen_name === "string") name = node.core.screen_name;
    else if (node.legacy && typeof node.legacy.screen_name === "string") name = node.legacy.screen_name;
    else if (typeof node.screen_name === "string") name = node.screen_name;
    if (!isHandle(name)) return null;
    var userish =
      node.__typename === "User" ||
      node.rest_id != null ||
      node.id_str != null ||
      typeof node.following === "boolean" ||
      (node.relationship_perspectives && typeof node.relationship_perspectives === "object") ||
      (node.legacy && typeof node.legacy.screen_name === "string");
    if (!userish) return null;
    return name;
  }

  function viewerFollowingOfUserNode(node) {
    var rel = node.relationship_perspectives;
    if (rel && typeof rel.following === "boolean") return rel.following;
    var legacy = node.legacy;
    if (legacy && typeof legacy.following === "boolean") return legacy.following;
    if (typeof node.following === "boolean") return node.following;
    return undefined;
  }

  function dedupe(list) {
    var map = new Map();
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var key = item.screen_name.toLowerCase();
      var prev = map.get(key);
      if (!prev) {
        map.set(key, {
          screen_name: item.screen_name,
          following: item.following,
          conflict: false
        });
      } else if (prev.following !== item.following) {
        prev.conflict = true;
      }
    }
    var out = [];
    map.forEach(function (value) {
      if (!value.conflict) {
        out.push({ screen_name: value.screen_name, following: value.following });
      }
    });
    return out;
  }

  function extractFollowStates(data) {
    var found = [];
    var seen = typeof WeakSet === "function" ? new WeakSet() : null;
    function visit(node, depth) {
      if (!node || typeof node !== "object" || depth > 80) return;
      if (seen) {
        if (seen.has(node)) return;
        seen.add(node);
      }
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) visit(node[i], depth + 1);
        return;
      }
      if (node.__typename !== "UserUnavailable") {
        var screen = screenNameOfUserNode(node);
        var following = viewerFollowingOfUserNode(node);
        if (screen && typeof following === "boolean") {
          found.push({ screen_name: screen, following: following });
        }
      }
      var keys = Object.keys(node);
      for (var k = 0; k < keys.length; k++) {
        if (SKIP_KEYS[keys[k]]) continue;
        var child = node[keys[k]];
        if (child && typeof child === "object") visit(child, depth + 1);
      }
    }
    try {
      visit(data, 0);
    } catch (error) {
      return dedupe(found);
    }
    return dedupe(found);
  }

  function followingFromConnections(connections) {
    if (!Array.isArray(connections) || connections.length === 0) return undefined;
    return connections.indexOf("following") !== -1;
  }

  function statesFromLookup(rows) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || !isHandle(row.screen_name)) continue;
      var following = followingFromConnections(row.connections);
      if (typeof following !== "boolean") continue;
      out.push({ screen_name: row.screen_name, following: following });
    }
    return dedupe(out);
  }

  function freshFollowing(row, now, ttl) {
    if (!row || typeof row.following !== "boolean" || typeof row.at !== "number") return undefined;
    if (now - row.at > ttl) return undefined;
    return row.following;
  }

  function decide(input) {
    input = input || {};
    if (!isHandle(input.screenName)) return "hide";
    if (input.viewer && input.screenName.toLowerCase() === String(input.viewer).toLowerCase()) {
      return "hide";
    }
    if (typeof input.domFollowing === "boolean") return input.domFollowing ? "hide" : "show";
    if (typeof input.cachedFollowing === "boolean") return input.cachedFollowing ? "hide" : "show";
    return "hide";
  }

  function syncBadge(el, show) {
    if (!el || !el.querySelectorAll) return;
    var existing = el.querySelectorAll("." + LABEL_CLASS);
    if (!show) {
      for (var i = 0; i < existing.length; i++) existing[i].remove();
      return;
    }
    var name = (screenNameFrom(el) || "").toLowerCase();
    var row = findMetaRow(el);
    if (
      existing.length === 1 &&
      existing[0].dataset.for === name &&
      existing[0].parentElement === row &&
      existing[0].textContent === LABEL_TEXT
    ) {
      return;
    }
    for (var j = 0; j < existing.length; j++) existing[j].remove();
    var span = el.ownerDocument.createElement("span");
    span.className = LABEL_CLASS;
    span.dataset.for = name;
    span.textContent = LABEL_TEXT;
    span.setAttribute("title", "当前登录账号还未关注此用户");
    span.setAttribute("translate", "no");
    row.appendChild(span);
  }

  root.PigCore = {
    MESSAGE_SOURCE: "pig-unfollow-badge",
    LABEL_CLASS: LABEL_CLASS,
    LABEL_TEXT: LABEL_TEXT,
    FRESH_MS: FRESH_MS,
    isHandle: isHandle,
    handleFromHref: handleFromHref,
    screenNameFrom: screenNameFrom,
    viewerFromDom: viewerFromDom,
    findMetaRow: findMetaRow,
    collectAccounts: collectAccounts,
    classifyFollowAria: classifyFollowAria,
    stateFromTestId: stateFromTestId,
    followStateFromCard: followStateFromCard,
    extractFollowStates: extractFollowStates,
    followingFromConnections: followingFromConnections,
    statesFromLookup: statesFromLookup,
    freshFollowing: freshFollowing,
    decide: decide,
    syncBadge: syncBadge
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
