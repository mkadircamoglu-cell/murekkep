// modules/youtube-player.js — Yüzen mini YouTube oynatıcı ve zaman damgası ekleyici.
// Sıfır bağımlılık, sıfır innerHTML (%100 XSS-güvenli DOM inşası).

const YT_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{3,32}$/;
const STYLE_ID = "mk-yt-mini-style";

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "www.music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

function parseDurationToken(raw) {
  const s = String(raw || "").trim();
  if (!s) return 0;
  // Salt sayı (ör. "123")
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.max(0, Math.floor(Number(s)));
  }
  // Saat:dakika:saniye (ör. "1:02:05" veya "04:32")
  if (/^\d{1,3}:\d{1,2}(?::\d{1,2})?$/.test(s)) {
    const parts = s.split(":").map(Number);
    if (parts.length === 3) return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    return Math.max(0, parts[0] * 60 + parts[1]);
  }
  // YouTube biçimi (ör. "1h2m3s", "2m30s", "45s")
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (m && (m[1] || m[2] || m[3])) {
    const h = Number(m[1] || 0);
    const min = Number(m[2] || 0);
    const sec = Number(m[3] || 0);
    return Math.max(0, h * 3600 + min * 60 + sec);
  }
  return 0;
}

/**
 * YouTube URL veya zaman parametresinden (`?t=123`, `?t=2m30s`, `&start=45`, `#t=1m5s`) saniye çıkarır.
 */
export function parseYouTubeTime(url) {
  if (typeof url === "number") {
    return Number.isFinite(url) && url > 0 ? Math.floor(url) : 0;
  }
  const raw = String(url || "").trim();
  if (!raw) return 0;

  // Doğrudan süre/saniye dizgesi verildiyse
  const direct = parseDurationToken(raw);
  if (direct > 0 || /^0+$/.test(raw)) return direct;

  let parsed = null;
  try {
    parsed = new URL(raw);
  } catch {
    try {
      parsed = new URL(raw.startsWith("?") || raw.startsWith("#") ? `https://www.youtube.com/watch${raw}` : `https://www.youtube.com/watch?${raw}`);
    } catch {
      return 0;
    }
  }

  for (const key of ["t", "start", "time_continue"]) {
    const val = parsed.searchParams.get(key);
    if (val !== null && val !== "") {
      const sec = parseDurationToken(val);
      if (sec > 0) return sec;
    }
  }

  if (parsed.hash) {
    const hash = parsed.hash.replace(/^#/, "");
    const tMatch = hash.match(/(?:^|&)t=([^&]+)/i);
    if (tMatch) {
      const sec = parseDurationToken(decodeURIComponent(tMatch[1]));
      if (sec > 0) return sec;
    }
  }

  return 0;
}

/**
 * Saniyeyi `04:32` veya `1:02:05` biçimine çevirir.
 */
export function formatTimestamp(sec) {
  const n = Number(sec);
  const total = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v) => String(v).padStart(2, "0");
  if (h > 0) {
    return `${h}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

function extractVideoId(videoId, url) {
  if (typeof videoId === "string" && VIDEO_ID_RE.test(videoId.trim())) {
    return videoId.trim();
  }
  if (typeof url !== "string" || !url.trim()) return "";
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  const host = parsed.hostname.toLowerCase();
  let candidate = "";
  if (host === "youtu.be" || host === "www.youtu.be") {
    candidate = parsed.pathname.split("/").filter(Boolean)[0] || "";
  } else if (YOUTUBE_HOSTS.has(host)) {
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (segs[0] === "watch") {
      candidate = parsed.searchParams.get("v") || "";
    } else if (segs[0] === "shorts" || segs[0] === "embed" || segs[0] === "live" || segs[0] === "v") {
      candidate = segs[1] || "";
    }
  }
  candidate = candidate.trim();
  return VIDEO_ID_RE.test(candidate) ? candidate : "";
}

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.mk-yt-mini {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 950;
  width: min(360px, calc(100vw - 24px));
  background: var(--surface, #f7f8fa);
  color: var(--ink, #18181b);
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 12px;
  box-shadow: var(--shadow-pop, 0 12px 32px rgba(15, 23, 42, 0.18));
  overflow: hidden;
  font-family: var(--font-ui, sans-serif);
  font-size: 13px;
}
.mk-yt-mini[hidden] { display: none; }
.mk-yt-mini-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  background: var(--paper, #fff);
  border-bottom: 1px solid var(--line, #e4e6eb);
}
.mk-yt-mini-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ink, #18181b);
  font-size: 12.5px;
}
.mk-yt-mini-iconbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-2, #52525b);
  font-size: 13px;
  cursor: pointer;
  text-decoration: none;
}
.mk-yt-mini-iconbtn:hover {
  background: var(--paper-2, #eff1f5);
  color: var(--ink, #18181b);
}
.mk-yt-mini-framewrap {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #000;
}
.mk-yt-mini.is-collapsed .mk-yt-mini-framewrap {
  display: none;
}
.mk-yt-mini-frame {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
.mk-yt-mini-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  background: var(--surface, #f7f8fa);
  border-top: 1px solid var(--line, #e4e6eb);
}
.mk-yt-mini-time {
  width: 72px;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--line, #e4e6eb);
  border-radius: 6px;
  background: var(--paper, #fff);
  color: var(--ink, #18181b);
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  text-align: center;
}
.mk-yt-mini-time:focus {
  outline: none;
  border-color: var(--accent, #4f46e5);
}
.mk-yt-mini-insert {
  flex: 1;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--accent, #4f46e5);
  border-radius: 6px;
  background: var(--accent, #4f46e5);
  color: var(--accent-fg, #fff);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.mk-yt-mini-insert:hover {
  filter: brightness(1.06);
}
.mk-yt-mini-status {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ink-3, #8b8d98);
  flex-shrink: 0;
}
.mk-yt-mini-status.is-synced {
  background: var(--success, #16a34a);
}
@media (max-width: 520px) {
  .mk-yt-mini {
    right: 12px;
    bottom: 12px;
    width: calc(100vw - 24px);
  }
}
`;
  document.head.appendChild(style);
}

/**
 * Sağ altta sabit kalan yüzen mini YouTube oynatıcı oluşturur.
 */
export function createMiniYouTubePlayer({ onInsertTimestamp, toast } = {}) {
  let root = null;
  let titleEl = null;
  let extLinkEl = null;
  let collapseBtn = null;
  let frameWrap = null;
  let iframeEl = null;
  let timerToggleBtn = null;
  let timeInputEl = null;
  let statusDotEl = null;

  let activeVideoId = "";
  let activeTitle = "";
  let currentSec = 0;
  let isPlaying = false;
  let isCollapsed = false;
  let syncedWithIframe = false;
  let openState = false;
  let tickTimer = null;
  let listeningAttached = false;

  function syncUi() {
    if (!root) return;
    const sec = Math.max(0, Math.floor(currentSec));
    if (timeInputEl && document.activeElement !== timeInputEl) {
      timeInputEl.value = formatTimestamp(sec);
    }
    if (timerToggleBtn) {
      timerToggleBtn.textContent = isPlaying ? "⏸" : "▶";
      timerToggleBtn.title = isPlaying ? "Sayacı duraklat" : "Sayacı başlat";
      timerToggleBtn.setAttribute("aria-label", isPlaying ? "Sayacı duraklat" : "Sayacı başlat");
    }
    if (statusDotEl) {
      statusDotEl.classList.toggle("is-synced", syncedWithIframe);
      statusDotEl.title = syncedWithIframe
        ? "YouTube oynatıcıyla senkronize"
        : "Yerel zaman sayacı (elle düzenleyebilirsiniz)";
    }
    if (extLinkEl && activeVideoId) {
      extLinkEl.href = `https://www.youtube.com/watch?v=${encodeURIComponent(activeVideoId)}&t=${sec}s`;
    }
  }

  function stopTicker() {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function startTicker() {
    stopTicker();
    tickTimer = setInterval(() => {
      if (!openState || !isPlaying) return;
      currentSec += 1;
      syncUi();
    }, 1000);
  }

  function postCommand(payload) {
    if (!iframeEl || !iframeEl.contentWindow) return;
    try {
      iframeEl.contentWindow.postMessage(JSON.stringify(payload), YT_EMBED_ORIGIN);
    } catch {
      /* iframe henüz hazır değilse yoksay */
    }
  }

  function requestIframeHandshake() {
    postCommand({ event: "listening", id: 1, channel: "widget" });
    postCommand({ event: "command", func: "addEventListener", args: ["onStateChange"] });
  }

  function onMessage(e) {
    if (!openState || !iframeEl) return;
    if (e.origin !== YT_EMBED_ORIGIN) return;
    if (iframeEl.contentWindow && e.source !== iframeEl.contentWindow) return;
    let data = e.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || typeof data !== "object") return;

    if (data.event === "onReady") {
      requestIframeHandshake();
      return;
    }

    if (data.event === "infoDelivery" && data.info && typeof data.info === "object") {
      if (typeof data.info.currentTime === "number" && Number.isFinite(data.info.currentTime) && data.info.currentTime >= 0) {
        currentSec = Math.floor(data.info.currentTime);
        syncedWithIframe = true;
      }
      if (typeof data.info.playerState === "number") {
        // 1: playing, 2: paused, 0: ended, -1: unstarted, 5: cued
        if (data.info.playerState === 1) {
          isPlaying = true;
          startTicker();
        } else if (data.info.playerState === 0 || data.info.playerState === 2 || data.info.playerState === -1 || data.info.playerState === 5) {
          isPlaying = false;
          stopTicker();
        }
      }
      syncUi();
    }
  }

  function ensureDom() {
    if (root) return;
    ensureStyles();

    root = document.createElement("aside");
    root.className = "mk-yt-mini";
    root.hidden = true;
    root.setAttribute("aria-label", "Mini YouTube oynatıcı");

    const head = document.createElement("div");
    head.className = "mk-yt-mini-head";

    statusDotEl = document.createElement("span");
    statusDotEl.className = "mk-yt-mini-status";
    head.appendChild(statusDotEl);

    titleEl = document.createElement("span");
    titleEl.className = "mk-yt-mini-title";
    titleEl.textContent = "YouTube";
    head.appendChild(titleEl);

    extLinkEl = document.createElement("a");
    extLinkEl.className = "mk-yt-mini-iconbtn";
    extLinkEl.target = "_blank";
    extLinkEl.rel = "noopener noreferrer";
    extLinkEl.textContent = "↗";
    extLinkEl.title = "YouTube'da aç";
    extLinkEl.setAttribute("aria-label", "YouTube'da aç");
    head.appendChild(extLinkEl);

    collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "mk-yt-mini-iconbtn";
    collapseBtn.textContent = "—";
    collapseBtn.title = "Küçült / Genişlet";
    collapseBtn.setAttribute("aria-label", "Küçült veya genişlet");
    collapseBtn.addEventListener("click", () => {
      isCollapsed = !isCollapsed;
      root.classList.toggle("is-collapsed", isCollapsed);
      collapseBtn.textContent = isCollapsed ? "□" : "—";
    });
    head.appendChild(collapseBtn);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mk-yt-mini-iconbtn";
    closeBtn.textContent = "×";
    closeBtn.title = "Oynatıcıyı kapat";
    closeBtn.setAttribute("aria-label", "Oynatıcıyı kapat");
    closeBtn.addEventListener("click", () => close());
    head.appendChild(closeBtn);

    frameWrap = document.createElement("div");
    frameWrap.className = "mk-yt-mini-framewrap";

    const controls = document.createElement("div");
    controls.className = "mk-yt-mini-controls";

    timerToggleBtn = document.createElement("button");
    timerToggleBtn.type = "button";
    timerToggleBtn.className = "mk-yt-mini-iconbtn";
    timerToggleBtn.textContent = "▶";
    timerToggleBtn.addEventListener("click", () => {
      isPlaying = !isPlaying;
      if (isPlaying) {
        startTicker();
        if (syncedWithIframe) postCommand({ event: "command", func: "playVideo", args: [] });
      } else {
        stopTicker();
        if (syncedWithIframe) postCommand({ event: "command", func: "pauseVideo", args: [] });
      }
      syncUi();
    });
    controls.appendChild(timerToggleBtn);

    timeInputEl = document.createElement("input");
    timeInputEl.type = "text";
    timeInputEl.className = "mk-yt-mini-time";
    timeInputEl.value = "00:00";
    timeInputEl.setAttribute("aria-label", "Aktif video saniyesi (ör. 04:32)");
    timeInputEl.title = "Elle saniye düzenleyin (ör. 04:32 veya 272) ve Enter'a basın";
    const commitManualTime = () => {
      const parsed = parseDurationToken(timeInputEl.value);
      seekTo(parsed);
    };
    timeInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitManualTime();
        timeInputEl.blur();
      }
    });
    timeInputEl.addEventListener("blur", commitManualTime);
    controls.appendChild(timeInputEl);

    const insertBtn = document.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "mk-yt-mini-insert";
    insertBtn.textContent = "+ Damga (Alt+T)";
    insertBtn.addEventListener("click", () => insertCurrentTimestamp());
    controls.appendChild(insertBtn);

    root.addEventListener("keydown", (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "t" || e.key === "T")) {
        e.preventDefault();
        insertCurrentTimestamp();
      }
    });

    root.appendChild(head);
    root.appendChild(frameWrap);
    root.appendChild(controls);
    document.body.appendChild(root);

    if (!listeningAttached) {
      window.addEventListener("message", onMessage);
      listeningAttached = true;
    }
  }

  function buildEmbedUrl(videoId, startSec) {
    const start = Math.max(0, Math.floor(Number(startSec) || 0));
    const qs = new URLSearchParams({
      enablejsapi: "1",
      autoplay: "1",
      start: String(start),
      rel: "0",
    });
    return `${YT_EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}?${qs.toString()}`;
  }

  function open({ videoId, url, title = "", startSec } = {}) {
    const resolvedId = extractVideoId(videoId, url);
    if (!resolvedId) {
      toast?.("Geçerli bir YouTube video bağlantısı bulunamadı.", "error");
      return false;
    }
    const resolvedStart = (typeof startSec === "number" && Number.isFinite(startSec) && startSec >= 0)
      ? Math.floor(startSec)
      : parseYouTubeTime(url);

    ensureDom();
    activeVideoId = resolvedId;
    activeTitle = String(title || "").trim() || `YouTube (${resolvedId})`;
    currentSec = resolvedStart;
    syncedWithIframe = false;
    isPlaying = true;
    isCollapsed = false;
    openState = true;

    root.classList.remove("is-collapsed");
    collapseBtn.textContent = "—";
    titleEl.textContent = activeTitle;
    titleEl.title = activeTitle;

    // Eski iframe'i temizleyip yenisini oluştur (temiz autoplay ve history)
    while (frameWrap.firstChild) frameWrap.removeChild(frameWrap.firstChild);
    iframeEl = document.createElement("iframe");
    iframeEl.className = "mk-yt-mini-frame";
    iframeEl.title = activeTitle;
    iframeEl.allow = "autoplay; encrypted-media; picture-in-picture";
    iframeEl.referrerPolicy = "strict-origin-when-cross-origin";
    iframeEl.allowFullscreen = true;
    iframeEl.addEventListener("load", () => {
      setTimeout(requestIframeHandshake, 250);
    });
    iframeEl.src = buildEmbedUrl(resolvedId, resolvedStart);
    frameWrap.appendChild(iframeEl);

    root.hidden = false;
    syncUi();
    startTicker();
    return true;
  }

  function seekTo(seconds) {
    const sec = Math.max(0, Math.floor(Number(seconds) || 0));
    currentSec = sec;
    syncUi();
    if (openState && iframeEl) {
      postCommand({ event: "command", func: "seekTo", args: [sec, true] });
    }
    return sec;
  }

  function insertCurrentTimestamp() {
    if (!openState || !activeVideoId) {
      toast?.("Açık bir mini YouTube oynatıcı yok.", "warn");
      return "";
    }
    const sec = Math.max(0, Math.floor(currentSec));
    const formatted = formatTimestamp(sec);
    const watchUrl = `https://www.youtube.com/watch?v=${activeVideoId}&t=${sec}s`;
    const snippet = `[▶ ${formatted}](${watchUrl}) `;
    onInsertTimestamp?.(snippet, {
      videoId: activeVideoId,
      seconds: sec,
      formatted,
      url: watchUrl,
    });
    toast?.(`Zaman damgası eklendi: ${formatted}`, "action");
    return snippet;
  }

  function close() {
    openState = false;
    isPlaying = false;
    syncedWithIframe = false;
    stopTicker();
    if (iframeEl) {
      iframeEl.src = "about:blank";
      iframeEl.remove();
      iframeEl = null;
    }
    if (root) root.hidden = true;
  }

  function isOpen() {
    return openState;
  }

  function getCurrentTime() {
    return Math.max(0, Math.floor(currentSec));
  }

  function destroy() {
    close();
    if (listeningAttached) {
      window.removeEventListener("message", onMessage);
      listeningAttached = false;
    }
    if (root) {
      root.remove();
      root = null;
    }
  }

  return {
    open,
    seekTo,
    insertCurrentTimestamp,
    getCurrentTime,
    close,
    isOpen,
    destroy,
  };
}
