(function () {
  "use strict";

  if (window.__PIG_UNFOLLOW_HOOKED__) return;
  window.__PIG_UNFOLLOW_HOOKED__ = true;

  var Pig = globalThis.PigCore;
  if (!Pig) return;

  var SOURCE = Pig.MESSAGE_SOURCE;
  var extractFollowStates = Pig.extractFollowStates;
  var isHandle = Pig.isHandle;
  // Public web-client bearer already shipped in x.com's own JavaScript.
  // It is not a user secret. Requests that use it stay on this page's origin.
  var BEARER =
    "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

  function post(payload) {
    payload.source = SOURCE;
    try {
      window.postMessage(payload, window.location.origin);
    } catch (error) {}
  }

  function interesting(url) {
    var value = String(url || "");
    if (!value) return false;
    if (/\/(jot|user_flow|live_pipeline|media|hashflag|ext_metrics|csp_report|video|fleets)(\/|\?|$)/i.test(value)) {
      return false;
    }
    return /\/i\/api\/|\/graphql\/|api\.x\.com\/|api\.twitter\.com\//.test(value);
  }

  function requestUrl(args) {
    var first = args[0];
    if (typeof first === "string") return first;
    if (first && typeof first.url === "string") return first.url;
    return "";
  }

  function emitUsers(data) {
    var users;
    try {
      users = extractFollowStates(data);
    } catch (error) {
      return;
    }
    if (!users || !users.length) return;
    post({ type: "follow-states", users: users.slice(0, 400) });
  }

  function readCt0() {
    try {
      var match = document.cookie.match(/(?:^|; )ct0=([^;]*)/);
      return match ? decodeURIComponent(match[1]) : "";
    } catch (error) {
      return "";
    }
  }

  function apiHeaders(ct0) {
    var lang = "en";
    try {
      lang = (document.documentElement.lang || "en").slice(0, 16);
    } catch (error) {}
    return {
      authorization: "Bearer " + BEARER,
      "x-csrf-token": ct0,
      "x-twitter-auth-type": "OAuth2Session",
      "x-twitter-active-user": "yes",
      "x-twitter-client-language": lang,
      accept: "application/json"
    };
  }

  function slimRow(row) {
    if (!row || typeof row !== "object") return null;
    return {
      screen_name: typeof row.screen_name === "string" ? row.screen_name : "",
      connections: Array.isArray(row.connections) ? row.connections.slice(0, 8) : []
    };
  }

  var origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function () {
      var args = arguments;
      var url = "";
      try {
        url = requestUrl(args);
      } catch (error) {}
      var pending;
      try {
        pending = origFetch.apply(this, args);
      } catch (error) {
        return origFetch.apply(this, args);
      }
      if (!pending || typeof pending.then !== "function" || !interesting(url)) return pending;
      return pending.then(function (res) {
        try {
          var finalUrl = (res && res.url) || url;
          if (interesting(finalUrl) && res && typeof res.clone === "function") {
            res
              .clone()
              .json()
              .then(emitUsers)
              .catch(function () {});
          }
        } catch (error) {}
        return res;
      });
    };
  }


  function getJsonFirst(urls) {
    var index = 0;
    function next() {
      if (index >= urls.length) return Promise.resolve({ ok: false, status: 0, body: null });
      var url = urls[index++];
      return getJson(url).then(function (result) {
        if (result && result.ok) return result;
        return next();
      });
    }
    return next();
  }

  function getJson(url) {
    var ct0 = readCt0();
    if (!ct0 || typeof origFetch !== "function") {
      return Promise.resolve({ ok: false, status: 401, body: null });
    }
    return origFetch(url, {
      method: "GET",
      credentials: "include",
      headers: apiHeaders(ct0)
    }).then(function (res) {
      if (!res || !res.ok) {
        return { ok: false, status: res ? res.status : 0, body: null };
      }
      return res.json().then(function (body) {
        return { ok: true, status: 200, body: body };
      });
    });
  }

  function onPageMessage(event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data.source !== SOURCE) return;
    if (data.type === "lookup-request") {
      var names = Array.isArray(data.names) ? data.names.filter(isHandle).slice(0, 100) : [];
      if (!names.length) {
        post({ type: "lookup-result", id: data.id, ok: false, status: 0, rows: [] });
        return;
      }
      var query = names.map(encodeURIComponent).join(",");
      var urls = [
        "https://api.x.com/1.1/friendships/lookup.json?screen_name=" + query,
        window.location.origin + "/i/api/1.1/friendships/lookup.json?screen_name=" + query
      ];
      getJsonFirst(urls)
        .then(function (result) {
          var rows = [];
          if (result.ok && Array.isArray(result.body)) {
            for (var i = 0; i < result.body.length; i++) {
              var slim = slimRow(result.body[i]);
              if (slim) rows.push(slim);
            }
          }
          post({
            type: "lookup-result",
            id: data.id,
            ok: !!result.ok,
            status: result.status || 0,
            rows: rows
          });
        })
        .catch(function () {
          post({ type: "lookup-result", id: data.id, ok: false, status: 0, rows: [] });
        });
    } else if (data.type === "whoami-request") {
      getJsonFirst([
        "https://api.x.com/1.1/account/verify_credentials.json?skip_status=true&include_entities=false",
        window.location.origin + "/i/api/1.1/account/verify_credentials.json?skip_status=true&include_entities=false"
      ])
        .then(function (result) {
          var name = "";
          if (result.ok && result.body && isHandle(result.body.screen_name)) {
            name = result.body.screen_name;
          }
          post({ type: "whoami-result", id: data.id, screen_name: name });
        })
        .catch(function () {
          post({ type: "whoami-result", id: data.id, screen_name: "" });
        });
    }
  }

  window.addEventListener("message", onPageMessage);

  if (window.XMLHttpRequest && XMLHttpRequest.prototype) {
    var origOpen = XMLHttpRequest.prototype.open;
    var origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        this.__pigUrl = url == null ? "" : String(url);
      } catch (error) {
        this.__pigUrl = "";
      }
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      try {
        if (interesting(this.__pigUrl) && !this.__pigListening) {
          this.__pigListening = true;
          this.addEventListener("load", function () {
            try {
              if (this.responseType === "json" && this.response) {
                emitUsers(this.response);
                return;
              }
              if (this.responseType && this.responseType !== "text") return;
              var text = this.responseText;
              if (!text || (text.charAt(0) !== "{" && text.charAt(0) !== "[")) return;
              emitUsers(JSON.parse(text));
            } catch (error) {}
          });
        }
      } catch (error) {}
      return origSend.apply(this, arguments);
    };
  }
})();
