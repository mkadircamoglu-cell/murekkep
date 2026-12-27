'use strict';

// lib/flashcard-local.js — Mürekkep yerleşik, sıfır bağımlılıklı FSRS-6 kart motoru.
// Harici ~/flashcard uygulaması kurulu olmadığında (ör. GitHub'dan indiren kullanıcılar)
// otomatik devreye girer ve kartları atomik olarak <vault>/.murekkep/cards.json içinde saklar.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const md = require('./markdown');

const STORE_VERSION = 1;
const DEFAULT_DAILY_NEW_LIMIT = 15;
const MAX_REVIEWS_LOG = 5000;
const CARD_TYPES = new Set(['image_vocab', 'cloze_production', 'chunk_context']);
const CARD_STATUSES = new Set(['inbox', 'active', 'suspended', 'archived']);

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysKey(dateKey, delta) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  return localDateKey(new Date(y, m - 1, d + delta, 12, 0, 0));
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function formatIntervalLabel(days) {
  const d = Number(days);
  if (!Number.isFinite(d) || d <= 0) return '10 dk';
  if (d < 1 / 24) {
    const mins = Math.max(1, Math.round(d * 24 * 60));
    return `${mins} dk`;
  }
  if (d < 1) {
    const hours = Math.max(1, Math.round(d * 24));
    return `${hours} sa`;
  }
  if (d < 14) {
    return `${Math.max(1, Math.round(d))} gün`;
  }
  if (d < 45) {
    const w = d / 7;
    return `${w >= 3.5 ? Math.round(w) : Number(w.toFixed(1))} hf`;
  }
  if (d < 365) {
    const mo = d / 30;
    return `${mo >= 6 ? Math.round(mo) : Number(mo.toFixed(1))} ay`;
  }
  return `${Number((d / 365).toFixed(1))} yıl`;
}

// Hafif FSRS-6 uyumlu aralıklı tekrar zamanlayıcısı (4 dereceli: 1 Tekrar, 2 Zor, 3 Bildim, 4 Kolay)
function scheduleFsrs(prevFsrs, rating, nowMs = Date.now()) {
  const r = Number(rating);
  const prev = prevFsrs && typeof prevFsrs === 'object' ? prevFsrs : {};
  const state = prev.state || 'new';
  let stability = Number.isFinite(Number(prev.stability)) ? Number(prev.stability) : 0;
  let difficulty = Number.isFinite(Number(prev.difficulty)) ? Number(prev.difficulty) : 5.0;
  let reps = Number.isFinite(Number(prev.reps)) ? Number(prev.reps) : 0;
  let lapses = Number.isFinite(Number(prev.lapses)) ? Number(prev.lapses) : 0;
  const lastMs = prev.last_review_at ? Date.parse(prev.last_review_at) : NaN;
  const elapsedDays = Number.isFinite(lastMs) ? Math.max(0, (nowMs - lastMs) / 86400000) : 0;

  let nextState = state;
  let intervalDays = 1;

  if (state === 'new' || reps === 0) {
    if (r === 1) {
      stability = 0.4;
      difficulty = 6.8;
      intervalDays = 10 / 1440; // 10 dk
      nextState = 'learning';
      lapses += 1;
    } else if (r === 2) {
      stability = 1.2;
      difficulty = 5.9;
      intervalDays = 1;
      nextState = 'learning';
    } else if (r === 4) {
      stability = 6.5;
      difficulty = 3.6;
      intervalDays = 6;
      nextState = 'review';
    } else {
      stability = 3.2;
      difficulty = 4.9;
      intervalDays = 3;
      nextState = 'review';
    }
    reps += 1;
  } else {
    const retrievability = stability > 0 ? Math.pow(1 + elapsedDays / (9 * stability), -1) : 0.9;
    if (r === 1) {
      difficulty = clamp(difficulty + 1.1, 1, 10);
      stability = Math.max(0.5, stability * 0.35);
      intervalDays = 10 / 1440; // 10 dk
      nextState = 'relearning';
      lapses += 1;
    } else if (r === 2) {
      difficulty = clamp(difficulty + 0.35, 1, 10);
      stability = Math.max(1, stability * (1.25 + (1 - retrievability) * 0.4));
      intervalDays = Math.max(1, Math.round(stability));
      nextState = 'review';
    } else if (r === 4) {
      difficulty = clamp(difficulty - 0.75, 1, 10);
      const easeBoost = (11 - difficulty) * 0.32;
      stability = Math.max(2, stability * (1.8 + easeBoost));
      intervalDays = Math.max(2, Math.round(stability));
      nextState = 'review';
    } else {
      difficulty = clamp(difficulty - 0.15, 1, 10);
      const factor = 1.45 + (11 - difficulty) * 0.18 * (1 + (1 - retrievability) * 0.8);
      stability = Math.max(1, stability * factor);
      intervalDays = Math.max(1, Math.round(stability));
      nextState = 'review';
    }
    reps += 1;
  }

  intervalDays = Math.min(3650, intervalDays);
  const dueMs = nowMs + Math.round(intervalDays * 86400000);
  return {
    fsrs: {
      state: nextState,
      stability: Number(stability.toFixed(2)),
      difficulty: Number(difficulty.toFixed(2)),
      reps,
      lapses,
      due_at: new Date(dueMs).toISOString(),
      last_review_at: new Date(nowMs).toISOString(),
    },
    interval_days: Number(intervalDays.toFixed(4)),
    label: formatIntervalLabel(intervalDays),
  };
}

function buildRatingPreviews(card, nowMs = Date.now()) {
  const out = {};
  for (const r of [1, 2, 3, 4]) {
    const res = scheduleFsrs(card?.fsrs, r, nowMs);
    out[String(r)] = {
      interval_days: res.interval_days,
      label: res.label,
    };
  }
  return out;
}

function normalizeTags(tags) {
  const arr = Array.isArray(tags)
    ? tags
    : (typeof tags === 'string' ? tags.split(/[,\s]+/) : []);
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 60));
    if (out.length >= 20) break;
  }
  return out;
}

function normalizeContent(cardType, rawContent, prevContent = null) {
  const base = prevContent && typeof prevContent === 'object' ? { ...prevContent } : {};
  const src = rawContent && typeof rawContent === 'object' && !Array.isArray(rawContent) ? rawContent : {};
  const merged = { ...base, ...src };
  const str = (k, max = 1000) => {
    const v = merged[k];
    if (v === undefined || v === null) return '';
    return String(v).trim().slice(0, max);
  };
  const out = {
    english: str('english', 600),
    target: str('target', 300),
    cloze_sentence: str('cloze_sentence', 800),
    prompt_tr: str('prompt_tr', 600),
    hint: str('hint', 300),
    example_sentence: str('example_sentence', 800),
    alt_sentence: str('alt_sentence', 800),
    note: str('note', 1200),
    image_caption: str('image_caption', 400) || str('image_caption_tr', 400),
    image_caption_tr: str('image_caption_tr', 400) || str('image_caption', 400),
    origin_error: str('origin_error', 600),
    audio_text: str('audio_text', 600),
  };
  if (cardType === 'cloze_production' && !out.english && out.cloze_sentence) {
    out.english = out.cloze_sentence.replace(/\{\{([^}]+)\}\}/g, '$1').trim();
  }
  if (!out.audio_text) out.audio_text = out.english || out.target;
  return out;
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.murekkep-cards-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* yoksay */ }
    throw err;
  }
}

function createLocalFlashcardStore({ getVaultDir, dailyNewLimit = DEFAULT_DAILY_NEW_LIMIT } = {}) {
  function resolveStorePath() {
    const vaultDir = typeof getVaultDir === 'function' ? getVaultDir() : null;
    if (!vaultDir) return null;
    return path.join(vaultDir, '.murekkep', 'cards.json');
  }

  function readStore() {
    const storePath = resolveStorePath();
    const empty = { version: STORE_VERSION, cards: [], reviews: [] };
    if (!storePath) return empty;
    try {
      if (!fs.existsSync(storePath)) return empty;
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      return {
        version: STORE_VERSION,
        cards: Array.isArray(parsed?.cards) ? parsed.cards : [],
        reviews: Array.isArray(parsed?.reviews) ? parsed.reviews : [],
      };
    } catch {
      return empty;
    }
  }

  function writeStore(store) {
    const storePath = resolveStorePath();
    if (!storePath) throw new Error('Aktif kasa dizini bulunamadı.');
    const trimmed = {
      version: STORE_VERSION,
      cards: Array.isArray(store.cards) ? store.cards : [],
      reviews: Array.isArray(store.reviews) ? store.reviews.slice(-MAX_REVIEWS_LOG) : [],
    };
    atomicWriteJson(storePath, trimmed);
  }

  function filterByScope(cards, { deck, cardType } = {}) {
    return cards.filter((c) => {
      if (deck && deck !== 'all' && c.deck !== deck) return false;
      if (cardType && cardType !== 'all' && c.card_type !== cardType) return false;
      return true;
    });
  }

  function computeStreak(reviews, now = new Date()) {
    const activeDays = new Set();
    for (const r of reviews || []) {
      const dt = r?.reviewed_at ? new Date(r.reviewed_at) : null;
      if (dt && !Number.isNaN(dt.getTime())) activeDays.add(localDateKey(dt));
    }
    if (!activeDays.size) return 0;
    const today = localDateKey(now);
    let cursor = activeDays.has(today) ? today : addDaysKey(today, -1);
    let streak = 0;
    while (activeDays.has(cursor)) {
      streak += 1;
      cursor = addDaysKey(cursor, -1);
    }
    return streak;
  }

  function buildSummaryFromStore(store, { deck, cardType } = {}, now = new Date()) {
    const nowMs = now.getTime();
    const todayKey = localDateKey(now);
    const scoped = filterByScope(store.cards, { deck, cardType });
    const active = scoped.filter((c) => (c.status || 'active') === 'active');

    let dueReviews = 0;
    let newAvailable = 0;
    for (const c of active) {
      const st = c.fsrs?.state || 'new';
      if (st === 'new') {
        newAvailable += 1;
      } else {
        const dueMs = c.fsrs?.due_at ? Date.parse(c.fsrs.due_at) : 0;
        if (!Number.isFinite(dueMs) || dueMs <= nowMs) {
          dueReviews += 1;
        }
      }
    }

    const cardIdsInScope = new Set(scoped.map((c) => c.id));
    let reviewedToday = 0;
    let newStudiedToday = 0;
    for (const r of store.reviews) {
      if (deck || cardType) {
        if (!cardIdsInScope.has(r.card_id)) continue;
      }
      const dt = r?.reviewed_at ? new Date(r.reviewed_at) : null;
      if (dt && !Number.isNaN(dt.getTime()) && localDateKey(dt) === todayKey) {
        reviewedToday += 1;
        if (r.was_new) newStudiedToday += 1;
      }
    }

    const newRemainingQuota = Math.max(0, dailyNewLimit - newStudiedToday);
    const newAllowedToday = Math.min(newAvailable, newRemainingQuota);
    const remainingToday = dueReviews + newAllowedToday;

    return {
      total_cards: scoped.length,
      total_active: active.length,
      due_reviews: dueReviews,
      new_available: newAvailable,
      new_allowed_today: newAllowedToday,
      remaining_today: remainingToday,
      reviewed_today: reviewedToday,
      streak_days: computeStreak(store.reviews, now),
      kokoro_ready: false,
      engine: 'local',
    };
  }

  function getSummary(opts = {}) {
    const store = readStore();
    return buildSummaryFromStore(store, opts);
  }

  function getNextCard({ deck, cardType, allowExtraNew = false } = {}) {
    const now = new Date();
    const nowMs = now.getTime();
    const store = readStore();
    const summary = buildSummaryFromStore(store, { deck, cardType }, now);
    const active = filterByScope(store.cards, { deck, cardType })
      .filter((c) => (c.status || 'active') === 'active');

    const dueList = active
      .filter((c) => {
        const st = c.fsrs?.state || 'new';
        if (st === 'new') return false;
        const dueMs = c.fsrs?.due_at ? Date.parse(c.fsrs.due_at) : 0;
        return !Number.isFinite(dueMs) || dueMs <= nowMs;
      })
      .sort((a, b) => (Date.parse(a.fsrs?.due_at || 0) || 0) - (Date.parse(b.fsrs?.due_at || 0) || 0));

    if (dueList.length) {
      const card = dueList[0];
      const kind = (card.fsrs?.state === 'learning' || card.fsrs?.state === 'relearning') ? 'learning' : 'review';
      return {
        card,
        queue_kind: kind,
        previews: buildRatingPreviews(card, nowMs),
        summary,
      };
    }

    const newList = active
      .filter((c) => (c.fsrs?.state || 'new') === 'new')
      .sort((a, b) => (Date.parse(a.created_at || 0) || 0) - (Date.parse(b.created_at || 0) || 0));

    if (newList.length && (summary.new_allowed_today > 0 || allowExtraNew)) {
      const card = newList[0];
      return {
        card,
        queue_kind: 'new',
        previews: buildRatingPreviews(card, nowMs),
        summary,
      };
    }

    return {
      card: null,
      queue_kind: null,
      previews: {},
      summary,
    };
  }

  function submitReview({ cardId, rating, durationMs = 0 } = {}) {
    const id = String(cardId || '').trim();
    const r = Number(rating);
    if (!id) throw Object.assign(new Error('card_id gerekli.'), { statusCode: 400, code: 'invalid_payload' });
    if (!Number.isInteger(r) || r < 1 || r > 4) {
      throw Object.assign(new Error('rating 1-4 aralığında olmalıdır.'), { statusCode: 400, code: 'invalid_payload' });
    }
    const store = readStore();
    const idx = store.cards.findIndex((c) => c.id === id);
    if (idx === -1) {
      throw Object.assign(new Error('Kart bulunamadı.'), { statusCode: 404, code: 'not_found' });
    }
    const now = new Date();
    const nowMs = now.getTime();
    const card = store.cards[idx];
    const wasNew = (card.fsrs?.state || 'new') === 'new';
    const scheduled = scheduleFsrs(card.fsrs, r, nowMs);
    card.fsrs = scheduled.fsrs;
    card.updated_at = now.toISOString();
    store.reviews.push({
      card_id: id,
      rating: r,
      duration_ms: Math.max(0, Math.min(3600000, Number(durationMs) || 0)),
      was_new: wasNew,
      reviewed_at: now.toISOString(),
    });
    writeStore(store);
    return {
      card,
      rating: r,
      interval_days: scheduled.interval_days,
      label: scheduled.label,
      summary: buildSummaryFromStore(store, {}, now),
    };
  }

  function listDecks() {
    const nowMs = Date.now();
    const store = readStore();
    const map = new Map();
    for (const c of store.cards) {
      const deck = c.deck || 'Genel';
      if (!map.has(deck)) {
        map.set(deck, { deck, total: 0, active: 0, due: 0, new_count: 0 });
      }
      const entry = map.get(deck);
      entry.total += 1;
      if ((c.status || 'active') === 'active') {
        entry.active += 1;
        const st = c.fsrs?.state || 'new';
        if (st === 'new') {
          entry.new_count += 1;
        } else {
          const dueMs = c.fsrs?.due_at ? Date.parse(c.fsrs.due_at) : 0;
          if (!Number.isFinite(dueMs) || dueMs <= nowMs) entry.due += 1;
        }
      }
    }
    return [...map.values()].sort((a, b) => a.deck.localeCompare(b.deck, 'tr'));
  }

  function listCards({ status = 'all', cardType = 'all', deck = 'all', q = '', limit = 200 } = {}) {
    const store = readStore();
    const query = String(q || '').trim();
    const maxItems = Math.max(1, Math.min(1000, Number(limit) || 200));
    const filtered = store.cards.filter((c) => {
      if (status && status !== 'all' && (c.status || 'active') !== status) return false;
      if (cardType && cardType !== 'all' && c.card_type !== cardType) return false;
      if (deck && deck !== 'all' && (c.deck || 'Genel') !== deck) return false;
      if (query) {
        const ct = c.content || {};
        const hay = [
          c.deck,
          ...(c.tags || []),
          ct.english,
          ct.target,
          ct.cloze_sentence,
          ct.prompt_tr,
          ct.hint,
          ct.example_sentence,
          ct.note,
          ct.origin_error,
        ].filter(Boolean).join(' ');
        if (!md.turkishIncludes(hay, query)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => (Date.parse(b.updated_at || b.created_at || 0) || 0) - (Date.parse(a.updated_at || a.created_at || 0) || 0));
    return filtered.slice(0, maxItems);
  }

  function getCard(cardId) {
    const id = String(cardId || '').trim();
    if (!id) return null;
    const store = readStore();
    return store.cards.find((c) => c.id === id) || null;
  }

  function createCard(payload = {}) {
    const cardType = CARD_TYPES.has(payload.card_type) ? payload.card_type : 'chunk_context';
    const content = normalizeContent(cardType, payload.content);
    if (!content.english && !content.cloze_sentence && !content.prompt_tr && !content.target) {
      throw Object.assign(new Error('Kart içeriği boş olamaz.'), { statusCode: 400, code: 'invalid_payload' });
    }
    const status = CARD_STATUSES.has(payload.status) ? payload.status : 'active';
    const deck = String(payload.deck || 'Genel').trim().slice(0, 80) || 'Genel';
    const tags = normalizeTags(payload.tags);
    const nowIso = new Date().toISOString();
    const card = {
      id: `lc_${crypto.randomBytes(6).toString('hex')}`,
      card_type: cardType,
      deck,
      tags,
      status,
      origin: String(payload.origin || 'human').trim().slice(0, 40) || 'human',
      content,
      created_at: nowIso,
      updated_at: nowIso,
      fsrs: {
        state: 'new',
        stability: 0,
        difficulty: 5.0,
        reps: 0,
        lapses: 0,
        due_at: nowIso,
        last_review_at: null,
      },
    };
    const store = readStore();
    store.cards.push(card);
    writeStore(store);
    return card;
  }

  function updateCard(cardId, patch = {}) {
    const id = String(cardId || '').trim();
    if (!id) throw Object.assign(new Error('card_id gerekli.'), { statusCode: 400, code: 'invalid_payload' });
    const store = readStore();
    const idx = store.cards.findIndex((c) => c.id === id);
    if (idx === -1) {
      throw Object.assign(new Error('Kart bulunamadı.'), { statusCode: 404, code: 'not_found' });
    }
    const card = store.cards[idx];
    if (patch.card_type && CARD_TYPES.has(patch.card_type)) {
      card.card_type = patch.card_type;
    }
    if (typeof patch.deck === 'string' && patch.deck.trim()) {
      card.deck = patch.deck.trim().slice(0, 80);
    }
    if (patch.tags !== undefined) {
      card.tags = normalizeTags(patch.tags);
    }
    if (patch.status && CARD_STATUSES.has(patch.status)) {
      card.status = patch.status;
    }
    if (patch.content && typeof patch.content === 'object') {
      card.content = normalizeContent(card.card_type, patch.content, card.content);
    }
    if (patch.reset_progress) {
      card.fsrs = {
        state: 'new',
        stability: 0,
        difficulty: 5.0,
        reps: 0,
        lapses: 0,
        due_at: new Date().toISOString(),
        last_review_at: null,
      };
    }
    card.updated_at = new Date().toISOString();
    writeStore(store);
    return card;
  }

  function setCardStatus(cardId, status) {
    if (!CARD_STATUSES.has(status)) {
      throw Object.assign(new Error('Geçersiz kart durumu.'), { statusCode: 400, code: 'invalid_payload' });
    }
    return updateCard(cardId, { status });
  }

  function deleteCard(cardId) {
    const id = String(cardId || '').trim();
    if (!id) throw Object.assign(new Error('card_id gerekli.'), { statusCode: 400, code: 'invalid_payload' });
    const store = readStore();
    const before = store.cards.length;
    store.cards = store.cards.filter((c) => c.id !== id);
    if (store.cards.length === before) {
      throw Object.assign(new Error('Kart bulunamadı.'), { statusCode: 404, code: 'not_found' });
    }
    store.reviews = store.reviews.filter((r) => r.card_id !== id);
    writeStore(store);
    return { deleted: true, id };
  }

  function getDigest({ days = 7 } = {}) {
    const cleanDays = clamp(Math.round(Number(days) || 7), 1, 90);
    const cutoff = Date.now() - cleanDays * 86400000;
    const store = readStore();
    const recent = store.reviews.filter((r) => {
      const ms = r?.reviewed_at ? Date.parse(r.reviewed_at) : NaN;
      return Number.isFinite(ms) && ms >= cutoff;
    });
    const againCount = recent.filter((r) => Number(r.rating) === 1).length;
    return {
      days: cleanDays,
      reviews_count: recent.length,
      again_count: againCount,
      total_cards: store.cards.length,
      engine: 'local',
    };
  }

  return {
    getSummary,
    getNextCard,
    submitReview,
    listDecks,
    listCards,
    getCard,
    createCard,
    updateCard,
    setCardStatus,
    deleteCard,
    getDigest,
  };
}

module.exports = {
  createLocalFlashcardStore,
  scheduleFsrs,
  buildRatingPreviews,
  formatIntervalLabel,
};
