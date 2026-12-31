// audio.js — Yüzen ses kaydedici ve kasa içi ses kayıtları yöneticisi.
// Kayıt sırasında notun kendisi okunabilir ve kaydırılabilir kalır;
// kayıt bittiğinde dosya aktif dizine kaydedilip istendiğinde notlara eklenir.

import { foldTr } from "./markdown.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#icon-${name}`);
  svg.appendChild(use);
  return svg;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function pickRecordingFormat() {
  const candidates = [
    { mime: "audio/webm;codecs=opus", contentType: "audio/webm", ext: ".webm" },
    { mime: "audio/ogg;codecs=opus", contentType: "audio/ogg", ext: ".ogg" },
    { mime: "audio/mp4", contentType: "audio/mp4", ext: ".m4a" },
    { mime: "audio/webm", contentType: "audio/webm", ext: ".webm" },
  ];
  if (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function") {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mime)) return c;
    }
  }
  return { mime: "", contentType: "audio/webm", ext: ".webm" };
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const KNOWN_AUDIO_EXT_RE = /\.(mp3|m4a|wav|ogg|oga|opus|webm|weba|flac|aac)$/i;

export function createAudioRecorder({
  panelEl,
  triggerBtn,
  getContext,
  onSaveAudio,
  onListAudio,
  onDeleteAudio,
  onConfirm,
  onInsertAudio,
  onToast,
  onEnhanceAudio = null,
}) {
  if (!panelEl) return null;

  const format = pickRecordingFormat();
  let mode = "idle"; // idle | recording | paused | review
  let minimized = false;
  let activeTab = "record"; // record | library
  let afterBlockId = null;
  let userEditedName = false;
  let saving = false;

  let mediaStream = null;
  let recorder = null;
  let chunks = [];
  let recordedBlob = null;
  let previewUrl = "";
  let savedAudio = null;
  let replacingSession = null;

  let audioCtx = null;
  let analyser = null;
  let vizRaf = 0;

  let elapsedMs = 0;
  let startedAt = 0;
  let timerId = null;

  let libraryItems = [];
  let libraryLoaded = false;
  let libraryFilter = "";
  let expandedPlayerPath = null;
  let expandedPlayerCleanup = null;

  function cleanupExpandedPlayer() {
    if (!expandedPlayerCleanup) return;
    try {
      if (typeof expandedPlayerCleanup === "function") expandedPlayerCleanup();
      else if (typeof expandedPlayerCleanup.destroy === "function") expandedPlayerCleanup.destroy();
    } catch (_) { /* yoksay */ }
    expandedPlayerCleanup = null;
  }

  // DOM referansları
  const closeBtn = panelEl.querySelector("#audio-panel-close");
  const tabRecordBtn = panelEl.querySelector("#audio-tab-record");
  const tabLibraryBtn = panelEl.querySelector("#audio-tab-library");
  const tabRecordPane = panelEl.querySelector("#audio-pane-record");
  const tabLibraryPane = panelEl.querySelector("#audio-pane-library");
  const folderLabel = panelEl.querySelector("#audio-folder-label");
  const nameInput = panelEl.querySelector("#audio-name-input");
  const extBadge = panelEl.querySelector("#audio-ext-badge");
  const statusDot = panelEl.querySelector("#audio-status-dot");
  const statusText = panelEl.querySelector("#audio-status-text");
  const timerEl = panelEl.querySelector("#audio-timer");
  const vizEl = panelEl.querySelector("#audio-viz");
  const replaceHint = panelEl.querySelector("#audio-replace-hint");
  const errorBox = panelEl.querySelector("#audio-error-box");

  const controlsIdle = panelEl.querySelector("#audio-controls-idle");
  const controlsActive = panelEl.querySelector("#audio-controls-active");
  const controlsReview = panelEl.querySelector("#audio-controls-review");
  const startBtn = panelEl.querySelector("#audio-start-btn");
  const pauseBtn = panelEl.querySelector("#audio-pause-btn");
  const stopBtn = panelEl.querySelector("#audio-stop-btn");
  const cancelBtn = panelEl.querySelector("#audio-cancel-btn");
  const previewPlayer = panelEl.querySelector("#audio-preview-player");
  const saveInsertBtn = panelEl.querySelector("#audio-save-insert-btn");
  const saveOnlyBtn = panelEl.querySelector("#audio-save-only-btn");
  const newRecordBtn = panelEl.querySelector("#audio-new-btn");
  const retryBtn = panelEl.querySelector("#audio-retry-btn");

  const librarySearch = panelEl.querySelector("#audio-library-search");
  const libraryList = panelEl.querySelector("#audio-library-list");
  const libraryRefreshBtn = panelEl.querySelector("#audio-library-refresh");

  if (extBadge) extBadge.textContent = format.ext;

  // Küçültülmüş aktif kayıt hapı (panel kapatıldığında kayıt kaybolmasın)
  const miniPill = el("div", "audio-mini-pill");
  miniPill.hidden = true;
  miniPill.setAttribute("role", "status");
  miniPill.setAttribute("aria-live", "polite");
  const miniDot = el("span", "audio-status-dot audio-mini-dot");
  const miniLabel = el("span", "audio-mini-label mono", "00:00 · Kayıt");
  const miniExpandBtn = el("button", "mini-btn audio-mini-btn", "Büyüt");
  miniExpandBtn.type = "button";
  const miniStopBtn = el("button", "mini-btn primary audio-mini-btn audio-mini-stop", "Durdur");
  miniStopBtn.type = "button";
  miniPill.append(miniDot, miniLabel, miniExpandBtn, miniStopBtn);
  document.body.appendChild(miniPill);

  // Görselleştirici çubuklarını kur
  const vizBars = [];
  if (vizEl) {
    vizEl.textContent = "";
    for (let i = 0; i < 18; i += 1) {
      const bar = el("span", "audio-viz-bar");
      vizEl.appendChild(bar);
      vizBars.push(bar);
    }
  }

  function showError(msg) {
    if (!errorBox) return;
    if (!msg) {
      errorBox.hidden = true;
      errorBox.textContent = "";
    } else {
      errorBox.hidden = false;
      errorBox.textContent = msg;
    }
  }

  function defaultNameSuggestion() {
    const ctx = getContext?.() || {};
    const base = String(ctx.noteBase || "").trim();
    if (base) return `${base}-ses`;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `ses-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  }

  function syncFolderContext({ resetName = false } = {}) {
    const ctx = getContext?.() || {};
    const folder = ctx.folder || "";
    if (folderLabel) {
      folderLabel.textContent = folder ? `${folder}/` : "Kasa kökü (mevcut dizin)";
      folderLabel.title = folder || "Kasa kökü";
    }
    if (resetName || (!userEditedName && mode === "idle")) {
      if (nameInput) nameInput.value = defaultNameSuggestion();
      if (resetName) userEditedName = false;
    }
    if (saveInsertBtn) {
      saveInsertBtn.hidden = !ctx.notePath || (!savedAudio && !saving);
    }
  }

  function stopVisualizer() {
    if (vizRaf) {
      cancelAnimationFrame(vizRaf);
      vizRaf = 0;
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch (_) { /* yoksay */ }
      audioCtx = null;
    }
    analyser = null;
    for (const bar of vizBars) {
      bar.style.transform = "scaleY(0.14)";
    }
  }

  function startVisualizer(stream) {
    stopVisualizer();
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor || !vizBars.length) return;
    try {
      audioCtx = new AudioContextCtor();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const draw = () => {
        if (!analyser) return;
        if (mode === "recording") {
          analyser.getByteFrequencyData(data);
          const step = Math.max(1, Math.floor(data.length / vizBars.length));
          for (let i = 0; i < vizBars.length; i += 1) {
            const v = data[Math.min(data.length - 1, i * step)] / 255;
            const scale = Math.max(0.14, Math.min(1, 0.14 + v * 0.92));
            vizBars[i].style.transform = `scaleY(${scale.toFixed(3)})`;
          }
        } else {
          for (const bar of vizBars) bar.style.transform = "scaleY(0.14)";
        }
        vizRaf = requestAnimationFrame(draw);
      };
      vizRaf = requestAnimationFrame(draw);
    } catch (_) {
      stopVisualizer();
    }
  }

  function stopMediaStream() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (_) { /* yoksay */ }
      });
      mediaStream = null;
    }
  }

  function clearTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function getCurrentElapsedMs() {
    return mode === "recording" ? elapsedMs + (Date.now() - startedAt) : elapsedMs;
  }

  function updateTimerDisplay() {
    const total = getCurrentElapsedMs();
    const formatted = formatDuration(total);
    if (timerEl) timerEl.textContent = formatted;
    const stateLabel = mode === "paused" ? "Duraklatıldı" : (replacingSession ? "Yeniden" : "Kayıt");
    miniLabel.textContent = `${formatted} · ${stateLabel}`;
  }

  function clearPreview() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = "";
    }
    if (previewPlayer) {
      previewPlayer.pause();
      previewPlayer.removeAttribute("src");
      previewPlayer.load();
    }
    recordedBlob = null;
  }

  function clearReplacingSession({ revokePreview = true } = {}) {
    if (!replacingSession) return;
    if (revokePreview && replacingSession.previewUrl) {
      URL.revokeObjectURL(replacingSession.previewUrl);
    }
    replacingSession = null;
  }

  function restoreReplacingSession() {
    if (!replacingSession) return false;
    const prev = replacingSession;
    replacingSession = null;
    clearPreview();
    savedAudio = prev.audio || null;
    recordedBlob = prev.blob || null;
    previewUrl = prev.previewUrl || "";
    elapsedMs = prev.elapsedMs || 0;
    userEditedName = Boolean(prev.userEditedName);
    if (nameInput && typeof prev.fileNameInput === "string") {
      nameInput.value = prev.fileNameInput;
    }
    if (previewPlayer && previewUrl) {
      previewPlayer.src = previewUrl;
      previewPlayer.load();
    }
    mode = "review";
    syncUI();
    return true;
  }

  function syncUI() {
    panelEl.dataset.mode = mode;
    const isActiveRec = mode === "recording" || mode === "paused";
    const isReplacing = Boolean(replacingSession);
    const ctx = getContext?.() || {};
    if (!isActiveRec) minimized = false;
    miniPill.hidden = !(minimized && isActiveRec);
    miniDot.dataset.state = mode;
    if (triggerBtn) {
      triggerBtn.classList.toggle("is-recording", isActiveRec);
      triggerBtn.setAttribute("aria-pressed", !panelEl.hidden ? "true" : "false");
    }
    if (controlsIdle) controlsIdle.hidden = mode !== "idle";
    if (controlsActive) controlsActive.hidden = !isActiveRec;
    if (controlsReview) controlsReview.hidden = mode !== "review";
    if (vizEl) vizEl.hidden = mode === "review";

    if (statusDot) statusDot.dataset.state = saving ? "saving" : mode;
    if (statusText) {
      if (saving) {
        statusText.textContent = isReplacing ? "Yeni kayıt kaydediliyor…" : "Kaydediliyor…";
      } else if (mode === "recording") {
        statusText.textContent = isReplacing ? "Yeniden kaydediliyor…" : "Kaydediliyor…";
      } else if (mode === "paused") {
        statusText.textContent = "Duraklatıldı";
      } else if (mode === "review") {
        statusText.textContent = savedAudio
          ? `Kaydedildi · ${savedAudio.name}`
          : "Kayıt kaydedilemedi — tekrar deneyebilirsiniz";
      } else {
        statusText.textContent = "Kayıt için hazır";
      }
    }
    if (replaceHint) {
      const showHint = isReplacing && (isActiveRec || saving || (mode === "review" && !savedAudio));
      replaceHint.hidden = !showHint;
      if (showHint) {
        const prevName = replacingSession?.audio?.name;
        replaceHint.textContent = prevName
          ? `Önceki kayıt (“${prevName}”) korunuyor — yeni kaydı bitirirseniz çöpe taşınır, İptal ederseniz aynen kalır.`
          : "Önceki kayıt korunuyor — İptal ederseniz geri dönülür.";
      } else {
        replaceHint.textContent = "";
      }
    }
    if (pauseBtn) {
      pauseBtn.textContent = mode === "paused" ? "Devam Et" : "Duraklat";
    }
    if (saveInsertBtn) {
      saveInsertBtn.hidden = !ctx.notePath || (!savedAudio && !saving);
      saveInsertBtn.disabled = saving || !savedAudio;
    }
    if (saveOnlyBtn) {
      saveOnlyBtn.hidden = saving || Boolean(savedAudio) || !recordedBlob;
      saveOnlyBtn.disabled = saving;
    }
    if (newRecordBtn) {
      newRecordBtn.hidden = saving;
      newRecordBtn.disabled = saving;
      newRecordBtn.textContent = !savedAudio && isReplacing ? "Önceki Kayda Dön" : "Yeni Kayıt";
    }
    if (retryBtn) {
      retryBtn.disabled = saving;
    }
    updateTimerDisplay();
  }

  function setTab(nextTab) {
    activeTab = nextTab === "library" ? "library" : "record";
    tabRecordBtn?.classList.toggle("is-active", activeTab === "record");
    tabLibraryBtn?.classList.toggle("is-active", activeTab === "library");
    tabRecordBtn?.setAttribute("aria-selected", activeTab === "record" ? "true" : "false");
    tabLibraryBtn?.setAttribute("aria-selected", activeTab === "library" ? "true" : "false");
    if (tabRecordPane) tabRecordPane.hidden = activeTab !== "record";
    if (tabLibraryPane) tabLibraryPane.hidden = activeTab !== "library";
    if (activeTab === "library") void refreshLibrary();
  }

  function handleStartFailure(msg) {
    if (replacingSession) {
      restoreReplacingSession();
    }
    showError(msg);
  }

  async function startRecording() {
    showError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      handleStartFailure("Bu tarayıcıda mikrofon erişimi desteklenmiyor.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      handleStartFailure("Bu tarayıcıda MediaRecorder desteklenmiyor.");
      return;
    }
    clearPreview();
    savedAudio = null;
    chunks = [];
    elapsedMs = 0;

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        handleStartFailure("Mikrofon izni reddedildi. Tarayıcı adres çubuğundan mikrofon izni verin.");
      } else if (err?.name === "NotFoundError") {
        handleStartFailure("Sistemde kullanılabilir bir mikrofon bulunamadı.");
      } else {
        handleStartFailure(`Mikrofon açılamadı: ${err?.message || "bilinmeyen hata"}`);
      }
      return;
    }

    let activeRecorder;
    try {
      const options = format.mime ? { mimeType: format.mime } : {};
      activeRecorder = new MediaRecorder(mediaStream, options);
      recorder = activeRecorder;
    } catch (err) {
      stopMediaStream();
      handleStartFailure(`Kayıt başlatılamadı: ${err?.message || "desteklenmeyen biçim"}`);
      return;
    }

    activeRecorder.addEventListener("dataavailable", (e) => {
      if (recorder !== activeRecorder) return;
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });

    activeRecorder.addEventListener("stop", () => {
      if (recorder !== activeRecorder) return;
      recorder = null;
      clearTimer();
      stopVisualizer();
      stopMediaStream();
      if (mode === "idle") {
        chunks = [];
        return;
      }
      const mimeType = activeRecorder?.mimeType || format.contentType || "audio/webm";
      recordedBlob = new Blob(chunks, { type: mimeType });
      chunks = [];
      if (!recordedBlob.size) {
        if (replacingSession) {
          restoreReplacingSession();
          showError("Yeni kayıt boş oluştu, önceki kaydınız korundu.");
        } else {
          mode = "idle";
          showError("Kayıt boş oluştu, tekrar deneyin.");
          syncUI();
        }
        return;
      }
      previewUrl = URL.createObjectURL(recordedBlob);
      if (previewPlayer) {
        previewPlayer.src = previewUrl;
        previewPlayer.load();
      }
      savedAudio = null;
      mode = "review";
      if (minimized) {
        minimized = false;
        panelEl.hidden = false;
      }
      syncUI();
      void autoSaveRecording();
    });

    mode = "recording";
    startedAt = Date.now();
    activeRecorder.start(250);
    startVisualizer(mediaStream);
    clearTimer();
    timerId = setInterval(updateTimerDisplay, 200);
    syncUI();
  }

  function togglePause() {
    if (!recorder) return;
    if (mode === "recording" && recorder.state === "recording") {
      try { recorder.pause(); } catch (_) { return; }
      elapsedMs += Date.now() - startedAt;
      mode = "paused";
      syncUI();
    } else if (mode === "paused" && recorder.state === "paused") {
      try { recorder.resume(); } catch (_) { return; }
      startedAt = Date.now();
      mode = "recording";
      syncUI();
    }
  }

  function stopRecording() {
    if (!recorder) return;
    if (mode === "recording") elapsedMs += Date.now() - startedAt;
    if (recorder.state === "recording" || recorder.state === "paused") {
      try { recorder.stop(); } catch (_) { /* yoksay */ }
    }
  }

  function cancelRecording({ restorePrevious = false } = {}) {
    const activeRecorder = recorder;
    recorder = null;
    mode = "idle";
    clearTimer();
    stopVisualizer();
    if (activeRecorder && (activeRecorder.state === "recording" || activeRecorder.state === "paused")) {
      try { activeRecorder.stop(); } catch (_) { /* yoksay */ }
    }
    chunks = [];
    stopMediaStream();
    showError("");
    if (restorePrevious && replacingSession) {
      restoreReplacingSession();
      return;
    }
    elapsedMs = 0;
    savedAudio = null;
    clearPreview();
    clearReplacingSession({ revokePreview: true });
    syncUI();
  }

  function buildFinalFileName() {
    const raw = String(nameInput?.value || "").trim() || defaultNameSuggestion();
    const cleaned = raw.replace(/[<>:"/\\|?*#^[\]]/g, "").replace(/\s+/g, " ").trim() || "ses-kaydi";
    if (KNOWN_AUDIO_EXT_RE.test(cleaned)) return cleaned;
    return `${cleaned}${format.ext}`;
  }

  async function autoSaveRecording() {
    if (!recordedBlob || saving) return;
    showError("");
    saving = true;
    syncUI();
    try {
      const ctx = getContext?.() || {};
      const folder = ctx.folder || "";
      const fileName = buildFinalFileName();
      const replacePath = replacingSession?.audio?.path || "";
      const res = await onSaveAudio?.({
        blob: recordedBlob,
        fileName,
        folder,
        mimeType: format.contentType || recordedBlob.type || "audio/webm",
        ...(replacePath ? { replacePath } : {}),
      });
      const audio = res?.audio || res;
      if (!audio || !audio.name) throw new Error("Ses kaydı kaydedilemedi.");

      savedAudio = audio;
      let deleteWarningShown = false;
      let replacedOld = Boolean(audio.replacedPath || res?.replacedPath);
      if (!replacedOld && replacePath && replacePath !== audio.path && typeof onDeleteAudio === "function") {
        try {
          await onDeleteAudio(replacePath);
          replacedOld = true;
        } catch (_) {
          deleteWarningShown = true;
          onToast?.(`"${audio.name}" kaydedildi, ancak önceki kayıt çöpe taşınamadı.`, "info");
        }
      }
      clearReplacingSession({ revokePreview: true });

      if (replacedOld) {
        onToast?.(`"${audio.name}" kaydedildi (önceki kayıt çöp kutusuna taşındı).`, "success");
      } else if (!deleteWarningShown) {
        const where = audio.folder ? `${audio.folder}/` : "mevcut dizine";
        onToast?.(`"${audio.name}" ${where} kaydedildi.`, "success");
      }

      libraryLoaded = false;
      if (activeTab === "library") void refreshLibrary();
    } catch (err) {
      showError(err?.message || "Ses kaydı kaydedilirken hata oluştu.");
    } finally {
      saving = false;
      syncUI();
    }
  }

  function insertSavedIntoNote() {
    if (!savedAudio || saving) return;
    const ctx = getContext?.() || {};
    if (!ctx.notePath) return;
    const folder = ctx.folder || "";
    const embedTarget = (savedAudio.folder || "") === folder ? savedAudio.name : savedAudio.path;
    onInsertAudio?.({ ...savedAudio, embedTarget }, afterBlockId);
    onToast?.(`"${savedAudio.name}" nota eklendi.`, "success");
  }

  function startReRecord() {
    if (saving) return;
    if (!replacingSession && (savedAudio || recordedBlob)) {
      replacingSession = {
        audio: savedAudio,
        blob: recordedBlob,
        previewUrl,
        elapsedMs,
        fileNameInput: nameInput?.value || "",
        userEditedName,
      };
      savedAudio = null;
      recordedBlob = null;
      previewUrl = "";
      if (previewPlayer) {
        previewPlayer.pause();
        previewPlayer.removeAttribute("src");
        previewPlayer.load();
      }
    }
    void startRecording();
  }

  function resetToIdle() {
    if (saving) return;
    if (!savedAudio && replacingSession) {
      showError("");
      restoreReplacingSession();
      return;
    }
    clearReplacingSession({ revokePreview: true });
    savedAudio = null;
    clearPreview();
    mode = "idle";
    elapsedMs = 0;
    userEditedName = false;
    showError("");
    syncFolderContext({ resetName: true });
    syncUI();
  }

  function renderLibrary() {
    if (!libraryList) return;
    cleanupExpandedPlayer();
    libraryList.textContent = "";
    const ctx = getContext?.() || {};
    const curFolder = ctx.folder || "";
    const q = foldTr(libraryFilter);

    const filtered = libraryItems.filter((item) => {
      if (!q) return true;
      return foldTr(`${item.name} ${item.path}`).includes(q);
    });

    // Mevcut dizindeki kayıtları en üste taşı
    filtered.sort((a, b) => {
      const aHere = (a.folder || "") === curFolder ? 1 : 0;
      const bHere = (b.folder || "") === curFolder ? 1 : 0;
      if (aHere !== bHere) return bHere - aHere;
      return (b.mtime || 0) - (a.mtime || 0);
    });

    if (!filtered.length) {
      libraryList.appendChild(
        el("p", "audio-library-empty", libraryItems.length
          ? "Aramayla eşleşen ses kaydı yok."
          : "Henüz kayıtlı ses dosyası yok. Kaydet sekmesinden ilk kaydınızı oluşturun."),
      );
      return;
    }

    for (const item of filtered) {
      const card = el("div", "audio-lib-item");
      const isHere = (item.folder || "") === curFolder;
      const top = el("div", "audio-lib-top");

      const info = el("div", "audio-lib-info");
      const nameRow = el("div", "audio-lib-name-row");
      nameRow.appendChild(el("span", "audio-lib-name", item.name));
      if (isHere) nameRow.appendChild(el("span", "audio-lib-badge", "Bu dizin"));
      info.appendChild(nameRow);
      const subParts = [item.folder ? `${item.folder}/` : "Kasa kökü", formatBytes(item.size)];
      info.appendChild(el("small", "audio-lib-meta mono", subParts.join(" · ")));
      top.appendChild(info);

      const actions = el("div", "audio-lib-actions");
      const playBtn = el("button", "mini-btn audio-lib-play", expandedPlayerPath === item.path ? "Gizle" : "Dinle");
      playBtn.type = "button";
      playBtn.addEventListener("click", () => {
        expandedPlayerPath = expandedPlayerPath === item.path ? null : item.path;
        renderLibrary();
      });
      actions.appendChild(playBtn);

      if (ctx.notePath) {
        const insertBtn = el("button", "mini-btn primary", "Nota Ekle");
        insertBtn.type = "button";
        insertBtn.addEventListener("click", () => {
          const embedTarget = (item.folder || "") === curFolder ? item.name : item.path;
          onInsertAudio?.({ ...item, embedTarget }, afterBlockId);
          onToast?.(`"${item.name}" nota eklendi.`, "success");
        });
        actions.appendChild(insertBtn);
      }

      const copyBtn = el("button", "icon-btn audio-lib-copy");
      copyBtn.type = "button";
      copyBtn.title = "Markdown bağlantısını kopyala";
      copyBtn.setAttribute("aria-label", `${item.name} bağlantısını kopyala`);
      copyBtn.appendChild(icon("copy", 14));
      copyBtn.addEventListener("click", () => {
        const embedTarget = (item.folder || "") === curFolder ? item.name : item.path;
        const snippet = `![[${embedTarget}]]`;
        navigator.clipboard?.writeText(snippet).then(() => {
          onToast?.(`Kopyalandı: ${snippet}`, "success");
        }).catch(() => {
          onToast?.("Panoya kopyalanamadı.", "error");
        });
      });
      actions.appendChild(copyBtn);

      if (onDeleteAudio) {
        const delBtn = el("button", "icon-btn audio-lib-delete");
        delBtn.type = "button";
        delBtn.title = "Çöpe Taşı";
        delBtn.setAttribute("aria-label", `${item.name} kaydını çöpe taşı`);
        delBtn.appendChild(icon("trash", 14));
        delBtn.addEventListener("click", async () => {
          const ok = onConfirm
            ? await onConfirm({
                title: "Ses kaydı çöpe taşınsın mı?",
                message: `“${item.name}” çöp kutusuna taşınacak (vault/.trash).`,
                confirmLabel: "Çöpe Taşı",
                cancelLabel: "Vazgeç",
                danger: true,
              })
            : window.confirm(`“${item.name}” çöp kutusuna taşınsın mı?`);
          if (!ok) return;
          try {
            delBtn.disabled = true;
            await onDeleteAudio(item.path);
            if (expandedPlayerPath === item.path) expandedPlayerPath = null;
            if (savedAudio?.path === item.path) {
              savedAudio = null;
              clearPreview();
              if (mode === "review") {
                mode = "idle";
                elapsedMs = 0;
                syncUI();
              }
            }
            if (replacingSession?.audio?.path === item.path) {
              replacingSession.audio = null;
              syncUI();
            }
            libraryLoaded = false;
            onToast?.(`"${item.name}" çöp kutusuna taşındı.`, "action");
            await refreshLibrary();
          } catch (err) {
            delBtn.disabled = false;
            onToast?.(err?.message || "Ses kaydı silinemedi.", "error");
          }
        });
        actions.appendChild(delBtn);
      }

      top.appendChild(actions);
      card.appendChild(top);

      if (expandedPlayerPath === item.path) {
        const player = document.createElement("audio");
        player.className = "audio-player audio-lib-player";
        player.controls = true;
        player.preload = "metadata";
        player.src = `/api/audio/file?path=${encodeURIComponent(item.path)}&v=${encodeURIComponent(String(item.mtime || ""))}`;
        card.appendChild(player);
        if (typeof onEnhanceAudio === "function") {
          expandedPlayerCleanup = onEnhanceAudio(card, player, { src: player.src, toast: onToast }) || null;
        }
      }

      libraryList.appendChild(card);
    }
  }

  async function refreshLibrary() {
    if (!onListAudio) return;
    try {
      const res = await onListAudio();
      libraryItems = Array.isArray(res?.audio) ? res.audio : [];
      libraryLoaded = true;
      renderLibrary();
    } catch (_) {
      if (libraryList && !libraryLoaded) {
        libraryList.textContent = "";
        libraryList.appendChild(el("p", "audio-library-empty", "Ses kayıtları yüklenemedi."));
      }
    }
  }

  function open({ afterBlockId: targetAfterId = null, tab = "record" } = {}) {
    afterBlockId = targetAfterId;
    minimized = false;
    panelEl.hidden = false;
    syncFolderContext({ resetName: mode === "idle" && !userEditedName });
    setTab(tab);
    syncUI();
  }

  function close() {
    if (mode === "recording" || mode === "paused") {
      // Aktif kaydı silmek yerine ekran köşesinde mini kayıt hapına küçült.
      minimized = true;
      panelEl.hidden = true;
      syncUI();
      return;
    }
    minimized = false;
    panelEl.hidden = true;
    syncUI();
  }

  function toggle(opts = {}) {
    if (panelEl.hidden) open(opts);
    else close();
  }

  // Olay dinleyicileri
  closeBtn?.addEventListener("click", () => close());
  miniExpandBtn.addEventListener("click", () => open({ afterBlockId, tab: "record" }));
  miniStopBtn.addEventListener("click", () => {
    stopRecording();
    open({ afterBlockId, tab: "record" });
  });
  tabRecordBtn?.addEventListener("click", () => setTab("record"));
  tabLibraryBtn?.addEventListener("click", () => setTab("library"));
  nameInput?.addEventListener("input", () => { userEditedName = true; });
  nameInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && mode === "review") {
      e.preventDefault();
      if (!savedAudio && recordedBlob) {
        void autoSaveRecording();
      } else if (savedAudio) {
        insertSavedIntoNote();
      }
    }
  });
  startBtn?.addEventListener("click", () => { void startRecording(); });
  pauseBtn?.addEventListener("click", () => togglePause());
  stopBtn?.addEventListener("click", () => stopRecording());
  cancelBtn?.addEventListener("click", async () => {
    if (mode === "recording" || mode === "paused") {
      if (replacingSession) {
        const totalMs = getCurrentElapsedMs();
        if (totalMs >= 3000) {
          const prevName = replacingSession.audio?.name;
          const ok = onConfirm
            ? await onConfirm({
                title: "Yeniden kayıt iptal edilsin mi?",
                message: prevName
                  ? `Yeni deneme silinecek, önceki kaydınız (“${prevName}”) aynen korunacak.`
                  : "Yeni deneme silinecek, önceki kaydınız korunacak.",
                confirmLabel: "İptal et ve öncekini koru",
                cancelLabel: "Kayda devam et",
                danger: true,
              })
            : window.confirm("Yeniden kayıt iptal edilip önceki kayıt korunsun mu?");
          if (!ok) return;
        }
        cancelRecording({ restorePrevious: true });
        onToast?.("Yeniden kayıt iptal edildi — önceki kayıt korundu.", "info");
        return;
      }
      const ok = onConfirm
        ? await onConfirm({
            title: "Ses kaydı iptal edilsin mi?",
            message: "Devam eden ses kaydı silinecek ve geri alınamayacak.",
            confirmLabel: "Kaydı iptal et",
            cancelLabel: "Kayda devam et",
            danger: true,
          })
        : window.confirm("Devam eden ses kaydı iptal edilip silinsin mi?");
      if (!ok) return;
    }
    cancelRecording();
  });
  retryBtn?.addEventListener("click", () => startReRecord());
  newRecordBtn?.addEventListener("click", () => resetToIdle());
  saveInsertBtn?.addEventListener("click", () => insertSavedIntoNote());
  saveOnlyBtn?.addEventListener("click", () => { void autoSaveRecording(); });
  librarySearch?.addEventListener("input", () => {
    libraryFilter = librarySearch.value || "";
    renderLibrary();
  });
  libraryRefreshBtn?.addEventListener("click", () => { void refreshLibrary(); });

  window.addEventListener("beforeunload", (e) => {
    if (mode === "recording" || mode === "paused" || saving || (mode === "review" && !savedAudio && recordedBlob)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  syncUI();

  return {
    open,
    close,
    toggle,
    isOpen: () => !panelEl.hidden,
    isActive: () => mode === "recording" || mode === "paused",
    onContextChange() {
      if (!panelEl.hidden) {
        syncFolderContext({ resetName: false });
        if (activeTab === "library") renderLibrary();
      }
    },
    onVaultAudioEvent() {
      libraryLoaded = false;
      if (!panelEl.hidden && activeTab === "library") void refreshLibrary();
    },
  };
}
