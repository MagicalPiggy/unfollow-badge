(function () {
  var el = document.getElementById("status");
  if (!el || !globalThis.chrome || !chrome.storage || !chrome.storage.local) {
    if (el) el.textContent = "读不到状态。请确认插件已启用，并刷新 x.com。";
    return;
  }
  chrome.storage.local.get("pigUnfollowStatus").then(function (obj) {
    var s = obj && obj.pigUnfollowStatus;
    if (!s || !s.at) {
      el.textContent = "还没有读到 x.com 页面。打开 x.com 并刷新后再看这里。";
      return;
    }
    var age = Date.now() - s.at;
    var parts = [];
    if (age > 15000) {
      parts.push("最近一次检查是 " + Math.round(age / 1000) + " 秒前。如果刚打开页面，先刷新 x.com。");
    } else {
      parts.push("插件正在这一页运行。");
    }
    parts.push("这一屏识别到 " + (s.accounts || 0) + " 个账户，显示了 " + (s.labels || 0) + " 个「未关注」。");
    if (s.viewer) parts.push("当前识别到的登录账号是 @" + s.viewer + "。");
    else parts.push("还没识别到登录账号名。未登录时不会标记。");
    if ((s.accounts || 0) === 0) {
      parts.push("这一屏没有识别到账户。如果页面上明明有用户名，把截图发回来。");
    } else if ((s.labels || 0) === 0) {
      parts.push("识别到了账户，但还没确认哪些是未关注，所以暂时不标。");
    }
    el.textContent = parts.join("");
  }).catch(function () {
    el.textContent = "读不到状态。请刷新 x.com 后再打开这里。";
  });
})();
