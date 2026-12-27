(function () {
  try {
    var r = document.documentElement;
    var t = localStorage.getItem("murekkep-theme");
    if (t) {
      r.dataset.theme = t;
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      r.dataset.theme = "dark";
    }
    var w = parseInt(localStorage.getItem("murekkep-sidebar-width") || "", 10);
    if (w >= 220 && w <= 440) r.style.setProperty("--sidebar-w", w + "px");
    var bgRaw = localStorage.getItem("murekkep-bg-v1");
    if (bgRaw) {
      var bg = JSON.parse(bgRaw);
      if (bg && (bg.kind === "file" || (bg.kind === "url" && bg.url))) {
        var src = bg.kind === "file" ? ("/api/prefs/bg?v=" + (bg.version || 1)) : bg.url;
        r.classList.add("has-custom-bg");
        r.style.setProperty("--custom-bg-image", 'url("' + String(src).replace(/"/g, '\\"') + '")');
        if (typeof bg.opacity === "number") r.style.setProperty("--bg-veil", (100 - bg.opacity) + "%");
        if (typeof bg.blur === "number") r.style.setProperty("--bg-blur", bg.blur + "px");
      }
    }
    var featRaw = localStorage.getItem("murekkep-features-v1");
    if (featRaw) {
      var feats = JSON.parse(featRaw);
      var featKeys = [
        "flashcardBridge", "studyLab", "tradingPack",
        "journal", "todosCenter", "activityHeatmap", "vaultAudit", "versionHistory", "splitAndHover",
        "database", "canvasAndGraph", "drawingAndInk", "audioRecorder", "youtubeMini", "mathAndCodeHighlight", "pets"
      ];
      if (feats && typeof feats === "object") {
        for (var i = 0; i < featKeys.length; i += 1) {
          var fk = featKeys[i];
          if (feats[fk] === false) {
            r.setAttribute("data-feat-" + fk.replace(/([A-Z])/g, "-$1").toLowerCase(), "0");
          }
        }
      }
    }
  } catch (_) {}
})();
