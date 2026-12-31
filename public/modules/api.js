// modules/api.js — Mürekkep HTTP API istemcisi ve çakışma/keepalive yardımcıları.

export class ApiError extends Error {
  constructor(message, { status = 0, code = "", body = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export const CLIENT_ID = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const utf8Encoder = new TextEncoder();
const KEEPALIVE_MAX_BYTES = 60000;

export function canUseKeepalive(payload) {
  return utf8Encoder.encode(String(payload || "")).length < KEEPALIVE_MAX_BYTES;
}

export function withBaseMtime(obj, baseMtime) {
  if (typeof baseMtime === "number" && Number.isFinite(baseMtime) && baseMtime > 0) {
    obj.baseMtime = baseMtime;
  }
  return obj;
}

export function isConflictError(err) {
  return err?.status === 409 || err?.code === "mtime_conflict";
}

export async function requestJson(url, options = {}) {
  let res;
  let data = null;
  const { timeoutMs = 8000, ...fetchOpts } = options;
  const headers = { ...(fetchOpts.headers || {}), "X-Client-Id": CLIENT_ID };
  const ctrl = typeof AbortController === "function" && timeoutMs > 0 && !fetchOpts.signal
    ? new AbortController()
    : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    try {
      res = await fetch(url, {
        cache: "no-store",
        ...fetchOpts,
        headers,
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
    } catch (err) {
      if (err?.name === "AbortError") {
        throw new ApiError("İstek zaman aşımına uğradı, tekrar deneniyor.", { code: "timeout" });
      }
      throw new ApiError("Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.", { code: "network" });
    }
    try {
      data = await res.json();
    } catch (err) {
      if (err?.name === "AbortError") {
        throw new ApiError("İstek zaman aşımına uğradı, tekrar deneniyor.", { code: "timeout" });
      }
      /* gövde boş olabilir */
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok || data?.ok === false) {
    const err = new ApiError(data?.error || `İstek başarısız (${res.status})`, {
      status: res.status, code: data?.code || "", body: data,
    });
    if (data?.video) err.video = data.video;
    if (data?.fallback) err.fallback = true;
    throw err;
  }
  return data;
}

export const api = {
  health: () => requestJson("/api/health"),
  tree: () => requestJson("/api/tree"),
  note: (path) => requestJson(`/api/note?path=${encodeURIComponent(path)}`, { timeoutMs: 3000 }),
  create: (payload) => requestJson("/api/note", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }),
  save: (path, content, { keepalive = false, baseMtime = null } = {}) => {
    const payload = JSON.stringify(withBaseMtime({ path, content }, baseMtime));
    return requestJson("/api/note", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: Boolean(keepalive) && canUseKeepalive(payload),
      timeoutMs: 2500,
    });
  },
  remove: (path) => requestJson(`/api/note?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
  rename: (path, title) => requestJson("/api/rename", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, title }),
  }),
  createFolder: (path) => requestJson("/api/folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  }),
  deleteFolder: (path) => requestJson(`/api/folder?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
  renameFolder: (path, name) => requestJson("/api/folder/rename", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, name }),
  }),
  moveNote: (path, folder) => requestJson("/api/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, folder }),
  }),
  trashList: () => requestJson("/api/trash"),
  trashRestore: (name) => requestJson("/api/trash/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }),
  trashPurge: (name) => requestJson(
    name ? `/api/trash?name=${encodeURIComponent(name)}` : "/api/trash?all=1",
    { method: "DELETE" },
  ),
  search: (q, opts = {}) => requestJson(`/api/search?q=${encodeURIComponent(q || "")}`, opts),
  backlinks: (path) => requestJson(`/api/backlinks?path=${encodeURIComponent(path)}`),
  getPrefs: () => requestJson("/api/prefs"),
  savePrefs: (patch) => requestJson("/api/prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }),
  async uploadBg(file) {
    let res;
    try {
      res = await fetch(`/api/prefs/bg?name=${encodeURIComponent(file.name || "bg.png")}`, {
        method: "POST",
        body: file,
        headers: {
          "Content-Type": file.type && file.type.startsWith("image/") ? file.type : "application/octet-stream",
          "X-Client-Id": CLIENT_ID,
        },
      });
    } catch (_) {
      throw new ApiError("Arka plan görseli sunucuya yüklenemedi.", { code: "network" });
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* yok */ }
    if (!res.ok || data?.ok === false) {
      throw new ApiError(data?.error || `Arka plan yüklenemedi (${res.status})`, { status: res.status });
    }
    return data;
  },
  clearBg: () => requestJson("/api/prefs/bg", { method: "DELETE" }),
  index: (q) => requestJson(`/api/index?q=${encodeURIComponent(q || "")}`),
  assets: () => requestJson("/api/assets"),
  async upload(file, { dedupe = false } = {}) {
    let res;
    const qs = new URLSearchParams({ name: file.name });
    if (dedupe) qs.set("dedupe", "1");
    try {
      res = await fetch(`/api/upload?${qs.toString()}`, {
        method: "POST",
        body: file,
        headers: { "Content-Type": "application/octet-stream", "X-Client-Id": CLIENT_ID },
      });
    } catch (_) {
      throw new ApiError("Dosya yüklenemedi. Bağlantınızı kontrol edin.", { code: "network" });
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* yok */ }
    if (!res.ok || data?.ok === false) {
      throw new ApiError(data?.error || `Dosya yüklenemedi (${res.status})`, { status: res.status, code: data?.code || "" });
    }
    return data.asset;
  },
  async youtube(url) {
    let res;
    try {
      res = await fetch(`/api/youtube?url=${encodeURIComponent(url)}`);
    } catch (_) {
      return { fallback: true, video: null };
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* yok */ }
    if (res.status === 502 && data?.fallback && data?.video) {
      return { fallback: true, video: data.video };
    }
    if (!res.ok || data?.ok === false) {
      const err = new ApiError(data?.error || "Video bilgisi alınamadı.", { status: res.status, code: data?.code || "" });
      if (data?.video) err.video = data.video;
      throw err;
    }
    return { fallback: false, video: data.video };
  },
  async linkPreview(url) {
    const data = await requestJson(`/api/link-preview?url=${encodeURIComponent(url)}`);
    return { fallback: !!data.fallback, preview: data.preview };
  },
  async updateAsset(name, content, contentType = "image/svg+xml") {
    let res;
    try {
      res = await fetch(`/api/assets/${encodeURIComponent(name)}`, {
        method: "PUT",
        body: content,
        headers: { "Content-Type": contentType, "X-Client-Id": CLIENT_ID },
      });
    } catch (_) {
      throw new ApiError("Çizim güncellenemedi.", { code: "network" });
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* yok */ }
    if (!res.ok || data?.ok === false) {
      throw new ApiError(data?.error || `Çizim güncellenemedi (${res.status})`, { status: res.status });
    }
    return data.asset;
  },
  listAudio: () => requestJson("/api/audio"),
  deleteAudio: (path) => requestJson(`/api/audio?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
  async saveAudio({ blob, fileName, folder = "", mimeType = "audio/webm", replacePath = "" }) {
    let res;
    const qs = new URLSearchParams({ name: fileName });
    if (folder) qs.set("folder", folder);
    if (replacePath) qs.set("replace", replacePath);
    try {
      res = await fetch(`/api/audio?${qs.toString()}`, {
        method: "POST",
        body: blob,
        headers: {
          "Content-Type": mimeType || "application/octet-stream",
          "X-Client-Id": CLIENT_ID,
        },
      });
    } catch (_) {
      throw new ApiError("Ses kaydı kaydedilemedi. Bağlantınızı kontrol edin.", { code: "network" });
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* yok */ }
    if (!res.ok || data?.ok === false) {
      throw new ApiError(data?.error || `Ses kaydı kaydedilemedi (${res.status})`, { status: res.status, code: data?.code || "" });
    }
    return data;
  },
  canvas: (path) => requestJson(`/api/canvas?path=${encodeURIComponent(path)}`),
  createCanvas: (payload) => requestJson("/api/canvas", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  }),
  saveCanvas: (path, data, { keepalive = false, baseMtime = null } = {}) => {
    const payload = JSON.stringify(withBaseMtime({ path, data }, baseMtime));
    return requestJson("/api/canvas", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: Boolean(keepalive) && canUseKeepalive(payload),
      timeoutMs: 3000,
    });
  },
  removeCanvas: (path) => requestJson(`/api/canvas?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
  renameCanvas: (path, title) => requestJson("/api/canvas/rename", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, title }),
  }),
  graph: () => requestJson("/api/graph"),
  journal: () => requestJson("/api/journal"),
  journalToday: (payload) => requestJson("/api/journal/today", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  }),
  journalTomorrow: (date) => requestJson(date ? `/api/journal/tomorrow?date=${encodeURIComponent(date)}` : "/api/journal/tomorrow"),
  journalTomorrowAdd: (payload) => requestJson("/api/journal/tomorrow", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  }),
  journalTomorrowUpdate: (payload) => requestJson("/api/journal/tomorrow", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  }),
  journalTomorrowDelete: (index, date) => requestJson(
    `/api/journal/tomorrow?index=${encodeURIComponent(String(index))}${date ? `&date=${encodeURIComponent(date)}` : ""}`,
    { method: "DELETE" },
  ),
  ink: (path) => requestJson(`/api/ink?path=${encodeURIComponent(path)}`),
  saveInk: (path, { refWidth, strokes }, { keepalive = false, baseMtime = null } = {}) => {
    const payload = JSON.stringify(withBaseMtime({ path, refWidth, strokes }, baseMtime));
    return requestJson("/api/ink", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: Boolean(keepalive) && canUseKeepalive(payload),
      timeoutMs: 3000,
    });
  },
  vaults: () => requestJson("/api/vaults"),
  createVault: ({ name, parentDir }) => requestJson("/api/vaults", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "create", name, parentDir }),
  }),
  openVault: ({ name, path }) => requestJson("/api/vaults", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "open", name, path }),
  }),
  switchVault: (id) => requestJson("/api/vaults/switch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  }),
  renameVault: (id, name) => requestJson("/api/vaults/rename", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, name }),
  }),
  removeVault: (id) => requestJson(`/api/vaults?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  browseDir: (dir = "") => requestJson(`/api/vaults/browse?dir=${encodeURIComponent(dir)}`),
  activity: (days = 90) => requestJson(`/api/activity?days=${encodeURIComponent(String(days ?? 90))}`),
  todos: ({ includePrivate = false, includeDone = false } = {}) => {
    const qs = new URLSearchParams();
    if (includePrivate) qs.set("includePrivate", "1");
    if (includeDone) qs.set("includeDone", "1");
    const q = qs.toString();
    return requestJson(q ? `/api/todos?${q}` : "/api/todos");
  },
  toggleTodo: (payload) => requestJson("/api/todos/toggle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  }),
  audit: () => requestJson("/api/audit"),
  historyList: (path) => requestJson(`/api/history?path=${encodeURIComponent(path)}`),
  historyRead: (path, id) => requestJson(`/api/history?path=${encodeURIComponent(path)}&id=${encodeURIComponent(id)}`),
  historyRestore: (path, id) => requestJson("/api/history/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, id }),
  }),
  flashcardStatus: () => requestJson("/api/flashcard/status", { timeoutMs: 20000 }),
  flashcardSummary: ({ deck = "", cardType = "" } = {}) => {
    const qs = new URLSearchParams();
    if (deck) qs.set("deck", deck);
    if (cardType) qs.set("cardType", cardType);
    const q = qs.toString();
    return requestJson(q ? `/api/flashcard/summary?${q}` : "/api/flashcard/summary", { timeoutMs: 20000 });
  },
  flashcardNext: ({ deck = "", cardType = "", allowExtraNew = false } = {}) => {
    const qs = new URLSearchParams();
    if (deck) qs.set("deck", deck);
    if (cardType) qs.set("cardType", cardType);
    if (allowExtraNew) qs.set("allowExtraNew", "1");
    const q = qs.toString();
    return requestJson(q ? `/api/flashcard/next?${q}` : "/api/flashcard/next", { timeoutMs: 20000 });
  },
  flashcardReview: (payload) => requestJson("/api/flashcard/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
    timeoutMs: 20000,
  }),
  flashcardCreateCard: (payload) => requestJson("/api/flashcard/card", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
    timeoutMs: 45000,
  }),
  flashcardDecks: () => requestJson("/api/flashcard/decks", { timeoutMs: 20000 }),
  flashcardListCards: ({ status = "all", cardType = "all", deck = "all", q = "", limit = 200 } = {}) => {
    const qs = new URLSearchParams();
    if (status && status !== "all") qs.set("status", status);
    if (cardType && cardType !== "all") qs.set("cardType", cardType);
    if (deck && deck !== "all") qs.set("deck", deck);
    if (q) qs.set("q", q);
    if (limit) qs.set("limit", String(limit));
    const s = qs.toString();
    return requestJson(s ? `/api/flashcard/cards?${s}` : "/api/flashcard/cards", { timeoutMs: 25000 });
  },
  flashcardGetCard: (cardId) => requestJson(`/api/flashcard/card/${encodeURIComponent(String(cardId))}`, { timeoutMs: 20000 }),
  flashcardUpdateCard: (cardId, payload) => requestJson(`/api/flashcard/card/${encodeURIComponent(String(cardId))}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
    timeoutMs: 45000,
  }),
  flashcardSetStatus: (cardId, status) => requestJson(`/api/flashcard/card/${encodeURIComponent(String(cardId))}/status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
    timeoutMs: 20000,
  }),
  flashcardDeleteCard: (cardId) => requestJson(`/api/flashcard/card/${encodeURIComponent(String(cardId))}`, {
    method: "DELETE",
    timeoutMs: 20000,
  }),
  flashcardTts: (payload) => requestJson("/api/flashcard/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
    timeoutMs: 65000,
  }),
  flashcardDigest: (days = 7) => requestJson(`/api/flashcard/digest?days=${encodeURIComponent(String(days ?? 7))}`, { timeoutMs: 20000 }),
};
