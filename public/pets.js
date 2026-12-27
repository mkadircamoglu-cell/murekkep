// pets.js — Pencerede gezen minik piksel hayvanlar (kedi, siyah kedi, köpek, tilki, penguen, ördek).
// Saf Canvas piksel sanatı; sıfır dış bağımlılık, kapalıyken 0 CPU.

const STORAGE_KEY = "murekkep-pets-v1";

// 12x12 piksel ızgaralar: her karakter paletten bir renk seçer, '.' saydamdır.
const PET_DEFS = [
  {
    id: "cat-orange",
    name: "Tekir Kedi",
    speed: 44,
    palette: {
      o: "#f59e0b", // ana turuncu
      d: "#b45309", // koyu şerit/kontur
      l: "#fde68a", // göbek / açık
      e: "#18181b", // göz
      p: "#f472b6", // burun / kulak içi
    },
    frames: {
      walk1: [
        "............",
        "..d....d....",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dooopood...",
        "..dloold..d.",
        "..dooooodod.",
        "..doooood...",
        "..dloooold..",
        "..dd...dd...",
        "..d.....d...",
      ],
      walk2: [
        "............",
        "..d....d....",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dooopood...",
        "..dloold...d",
        "..doooood.d.",
        "..dooooodd..",
        "..dloooold..",
        "...dd.dd....",
        "...d...d....",
      ],
      idle: [
        "............",
        "............",
        "..d....d....",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dooopood...",
        "..dloold..d.",
        "..dooooodod.",
        "..dloooood..",
        "..doooood...",
        "..ddddddd...",
      ],
      sleep: [
        "............",
        "............",
        "............",
        "............",
        "............",
        "...d...d....",
        "..dod.dod...",
        ".dooooooood.",
        ".dodddooood.",
        ".dooooolood.",
        ".dddddddddd.",
        "............",
      ],
    },
  },
  {
    id: "cat-black",
    name: "Siyah Kedi",
    speed: 48,
    palette: {
      o: "#27272a",
      d: "#09090b",
      l: "#3f3f46",
      e: "#facc15",
      p: "#f472b6",
    },
    frames: {
      walk1: [
        "............",
        "..d....d....",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dooopood...",
        "..dloold..d.",
        "..dooooodod.",
        "..doooood...",
        "..dloooold..",
        "..dd...dd...",
        "..d.....d...",
      ],
      walk2: [
        "............",
        "..d....d....",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dooopood...",
        "..dloold...d",
        "..doooood.d.",
        "..dooooodd..",
        "..dloooold..",
        "...dd.dd....",
        "...d...d....",
      ],
      idle: [
        "............",
        "............",
        "..d....d....",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dooopood...",
        "..dloold..d.",
        "..dooooodod.",
        "..dloooood..",
        "..doooood...",
        "..ddddddd...",
      ],
      sleep: [
        "............",
        "............",
        "............",
        "............",
        "............",
        "...d...d....",
        "..dod.dod...",
        ".dooooooood.",
        ".dodddooood.",
        ".dooooolood.",
        ".dddddddddd.",
        "............",
      ],
    },
  },
  {
    id: "dog-corgi",
    name: "Corgi Köpek",
    speed: 52,
    palette: {
      o: "#ea8c34",
      d: "#7c2d12",
      w: "#fffbeb",
      e: "#18181b",
      r: "#ef4444",
    },
    frames: {
      walk1: [
        "............",
        ".dd....dd...",
        ".dod..dod...",
        ".dooooood...",
        ".doweeowd...",
        ".dwwwwwd....",
        "..drwwwd..d.",
        "..dooooodod.",
        "..dowwwod...",
        "..dwwwwwwd..",
        "..dd...dd...",
        "..w.....w...",
      ],
      walk2: [
        "............",
        ".dd....dd...",
        ".dod..dod...",
        ".dooooood...",
        ".doweeowd...",
        ".dwwwwwd....",
        "..drwwwd...d",
        "..doooood.d.",
        "..dowwwodd..",
        "..dwwwwwwd..",
        "...dd.dd....",
        "...w...w....",
      ],
      idle: [
        "............",
        "............",
        ".dd....dd...",
        ".dod..dod...",
        ".dooooood...",
        ".doweeowd...",
        ".dwwwwwd....",
        "..drwwwd..d.",
        "..dooooodod.",
        "..dwwwwood..",
        "..dwwwwwd...",
        "..ddddddd...",
      ],
      sleep: [
        "............",
        "............",
        "............",
        "............",
        "............",
        "..dd...dd...",
        ".dooooood...",
        ".dooddoooood",
        ".dwwwwwoooow",
        ".dwwwwwwwwd.",
        ".dddddddddd.",
        "............",
      ],
    },
  },
  {
    id: "fox",
    name: "Tilki",
    speed: 56,
    palette: {
      o: "#ea580c",
      d: "#431407",
      w: "#fff7ed",
      e: "#18181b",
    },
    frames: {
      walk1: [
        "............",
        ".dd....dd...",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dwwddwwd...",
        "..dwwwwd.ww.",
        "..dooooodow.",
        "..dooooodo..",
        "..dwoooood..",
        "..dd...dd...",
        "..d.....d...",
      ],
      walk2: [
        "............",
        ".dd....dd...",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dwwddwwd...",
        "..dwwwwd..ww",
        "..doooood.ow",
        "..dooooodoo.",
        "..dwoooood..",
        "...dd.dd....",
        "...d...d....",
      ],
      idle: [
        "............",
        "............",
        ".dd....dd...",
        ".dod..dod...",
        ".dooooood...",
        ".doeooeod...",
        ".dwwddwwd...",
        "..dwwwwd.ww.",
        "..dooooodow.",
        "..dwoooood..",
        "..doooood...",
        "..ddddddd...",
      ],
      sleep: [
        "............",
        "............",
        "............",
        "............",
        "............",
        "..dd...dd...",
        ".dooooood...",
        ".dodddoooww.",
        ".dwwwooooww.",
        ".doooooooow.",
        ".dddddddddd.",
        "............",
      ],
    },
  },
  {
    id: "penguin",
    name: "Penguen",
    speed: 34,
    palette: {
      b: "#1e293b",
      d: "#0f172a",
      w: "#f8fafc",
      y: "#f59e0b",
      e: "#020617",
    },
    frames: {
      walk1: [
        "............",
        "....dddd....",
        "...dbbbbd...",
        "..dbwbbwbd..",
        "..dbebbebd..",
        "..dbbyybbd..",
        "..dbbwwbbd..",
        ".dbbbwwbbbd.",
        ".db.bwwb.bd.",
        "....bwwb....",
        "...yy..yy...",
        "..yy....yy..",
      ],
      walk2: [
        "............",
        "....dddd....",
        "...dbbbbd...",
        "..dbwbbwbd..",
        "..dbebbebd..",
        "..dbbyybbd..",
        "..dbbwwbbd..",
        "..bbbwwbbb..",
        "..dbwwwwbd..",
        "....bwwb....",
        "....yyyy....",
        "...yy..yy...",
      ],
      idle: [
        "............",
        "....dddd....",
        "...dbbbbd...",
        "..dbwbbwbd..",
        "..dbebbebd..",
        "..dbbyybbd..",
        "..dbbwwbbd..",
        "..dbbwwbbd..",
        "..dbbwwbbd..",
        "...dbwwbd...",
        "...yy..yy...",
        "............",
      ],
      sleep: [
        "............",
        "............",
        "............",
        "....dddd....",
        "...dbbbbd...",
        "..dbddddbd..",
        "..dbbyybbd..",
        "..dbbwwbbd..",
        "..dbbwwbbd..",
        "...dbwwbd...",
        "...yy..yy...",
        "............",
      ],
    },
  },
  {
    id: "duck",
    name: "Ördek",
    speed: 40,
    palette: {
      y: "#facc15",
      d: "#ca8a04",
      o: "#f97316",
      e: "#18181b",
      l: "#fef08a",
    },
    frames: {
      walk1: [
        "............",
        "....dddd....",
        "...dyyyyd...",
        "..dyeyyyyd..",
        ".ooyyyyyyd..",
        "..odyyyyd...",
        "...dyyyyd...",
        "..dylllyyd..",
        "..dyyyyyyd..",
        "...dyyyyd...",
        "...oo..oo...",
        "..oo....oo..",
      ],
      walk2: [
        "............",
        "....dddd....",
        "...dyyyyd...",
        "..dyeyyyyd..",
        ".ooyyyyyyd..",
        "..odyyyyd...",
        "...dyyyyd...",
        "..dylllyyd..",
        "..dyyyyyyd..",
        "...dyyyyd...",
        "....oooo....",
        "...oo..oo...",
      ],
      idle: [
        "............",
        "............",
        "....dddd....",
        "...dyyyyd...",
        "..dyeyyyyd..",
        ".ooyyyyyyd..",
        "..odyyyyd...",
        "..dylllyyd..",
        "..dyyyyyyd..",
        "...dyyyyd...",
        "...oo..oo...",
        "............",
      ],
      sleep: [
        "............",
        "............",
        "............",
        "............",
        "....dddd....",
        "...dyyyyd...",
        "..dyddyyyd..",
        ".ooylllyyd..",
        "..dyyyyyyd..",
        "...dddddd...",
        "............",
        "............",
      ],
    },
  },
];

const PET_BY_ID = new Map(PET_DEFS.map((p) => [p.id, p]));

export function drawPetSprite(canvas, petDef, frameName, scale = 3, flipX = false) {
  const grid = petDef.frames[frameName] || petDef.frames.idle;
  const h = grid.length;
  const w = grid[0].length;
  const cw = w * scale;
  const ch = h * scale;
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, cw, ch);
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < h; y += 1) {
    const row = grid[y];
    for (let x = 0; x < w; x += 1) {
      const chKey = row[x];
      if (chKey === ".") continue;
      const color = petDef.palette[chKey];
      if (!color) continue;
      ctx.fillStyle = color;
      const drawX = flipX ? (w - 1 - x) * scale : x * scale;
      ctx.fillRect(drawX, y * scale, scale, scale);
    }
  }
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: !!parsed.enabled,
        active: Array.isArray(parsed.active) ? parsed.active.filter((id) => PET_BY_ID.has(id)) : ["cat-orange"],
        scale: parsed.scale === 4 ? 4 : 3,
      };
    }
  } catch (_) { /* yoksay */ }
  return { enabled: true, active: ["cat-orange"], scale: 3 };
}

function saveConfig(cfg) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch (_) { /* yoksay */ }
}

export function createPets({ onChange } = {}) {
  const config = loadConfig();
  if (!config.active.length) config.active = ["cat-orange"];

  const stage = document.createElement("div");
  stage.className = "pet-stage";
  stage.setAttribute("aria-hidden", "true");
  document.body.appendChild(stage);

  let actors = [];
  let ball = null; // { el, x, y, vx, vy, ttl }
  let rafId = null;
  let wakeTimerId = null;
  let sleepStartedAt = 0;
  let lastTs = 0;
  let activeBubbles = 0;
  const reducedMotionMq = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  let prefersReducedMotion = !!reducedMotionMq?.matches;

  function stageBounds() {
    const minX = 12;
    const maxX = Math.max(minX + 60, window.innerWidth - 52);
    return { minX, maxX };
  }

  function spawnBubble(x, y, text, cls = "") {
    const b = document.createElement("span");
    b.className = `pet-bubble ${cls}`.trim();
    b.textContent = text;
    b.style.left = `${Math.round(x)}px`;
    b.style.bottom = `${Math.round(y)}px`;
    stage.appendChild(b);
    activeBubbles += 1;
    setTimeout(() => {
      b.remove();
      activeBubbles = Math.max(0, activeBubbles - 1);
    }, 1100);
  }

  function clearWakeTimer() {
    if (wakeTimerId !== null) {
      clearTimeout(wakeTimerId);
      wakeTimerId = null;
    }
    sleepStartedAt = 0;
  }

  function flushSleepElapsed() {
    if (!sleepStartedAt) return;
    const elapsed = Math.max(0, (performance.now() - sleepStartedAt) / 1000);
    sleepStartedAt = 0;
    for (const a of actors) {
      if (a.mode === "idle" || a.mode === "sleep") {
        a.modeTimer -= elapsed;
        if (a.mode === "sleep") a.sleepBubbleTimer -= elapsed;
      }
    }
  }

  function actorNeedsFrame() {
    if (ball || activeBubbles > 0) return true;
    for (const a of actors) {
      if (a.y > 0 || a.vy > 0) return true;
      if (a.mode === "walk") return true;
    }
    return false;
  }

  function scheduleIdleWake() {
    clearWakeTimer();
    if (!config.enabled || document.hidden || !actors.length) return;
    let minWait = 2;
    for (const a of actors) {
      if (a.modeTimer > 0) minWait = Math.min(minWait, a.modeTimer);
      else minWait = 0.05;
      if (a.mode === "sleep") {
        minWait = Math.min(minWait, Math.max(0.1, a.sleepBubbleTimer));
      }
    }
    const delayMs = Math.max(50, Math.min(10000, Math.ceil(minWait * 1000)));
    sleepStartedAt = performance.now();
    wakeTimerId = setTimeout(() => {
      wakeTimerId = null;
      flushSleepElapsed();
      startLoop();
    }, delayMs);
  }

  function drawActorIfNeeded(a, frame) {
    const key = `${frame}|${a.dir}|${config.scale}`;
    if (a._renderedKey !== key) {
      a._renderedKey = key;
      // Sprite'larımız doğal olarak sola bakıyor (dir < 0); sağa giderken flipX = true
      drawPetSprite(a.canvas, a.def, frame, config.scale, a.dir > 0);
    }
    const rx = Math.round(a.x);
    const ry = Math.round(-a.y);
    const posKey = `${rx},${ry}`;
    if (a._posKey !== posKey) {
      a._posKey = posKey;
      a.el.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
    }
  }

  function buildActors() {
    stage.textContent = "";
    actors = [];
    ball = null;
    activeBubbles = 0;
    if (!config.enabled) return;
    const { minX, maxX } = stageBounds();
    const span = Math.max(80, maxX - minX);
    config.active.forEach((petId, index) => {
      const def = PET_BY_ID.get(petId);
      if (!def) return;
      const wrap = document.createElement("button");
      wrap.type = "button";
      wrap.className = "pet-actor";
      wrap.title = `${def.name} — sevmek için tıklayın`;
      wrap.tabIndex = -1;
      const canvas = document.createElement("canvas");
      canvas.className = "pet-canvas";
      wrap.appendChild(canvas);
      stage.appendChild(wrap);

      const startX = minX + ((index + 1) / (config.active.length + 1)) * span;
      const actor = {
        id: petId,
        def,
        el: wrap,
        canvas,
        x: startX,
        y: 0, // zıplama yüksekliği
        vy: 0,
        dir: index % 2 === 0 ? 1 : -1, // 1: sağa, -1: sola (sprite sola dönükse ters çevrilir)
        mode: prefersReducedMotion ? "idle" : "walk", // walk | idle | sleep
        modeTimer: prefersReducedMotion ? (6 + Math.random() * 6) : (3 + Math.random() * 5),
        animTimer: 0,
        frameToggle: false,
        sleepBubbleTimer: 0,
        _renderedKey: "",
        _posKey: "",
      };
      wrap.addEventListener("click", (e) => {
        e.stopPropagation();
        flushSleepElapsed();
        actor.vy = prefersReducedMotion ? 90 : 185;
        actor.mode = prefersReducedMotion ? "idle" : "walk";
        actor.modeTimer = 3.5;
        spawnBubble(actor.x + 12, 38 + config.scale * 3, "♥", "pet-heart");
        startLoop();
      });
      drawActorIfNeeded(actor, "idle");
      actors.push(actor);
    });
  }

  function throwBall() {
    if (!config.enabled) return;
    flushSleepElapsed();
    if (ball) ball.el.remove();
    const { minX, maxX } = stageBounds();
    const elBall = document.createElement("div");
    elBall.className = "pet-ball";
    stage.appendChild(elBall);
    const startX = minX + Math.random() * (maxX - minX);
    ball = {
      el: elBall,
      x: startX,
      y: 120 + Math.random() * 60,
      vx: (Math.random() < 0.5 ? -1 : 1) * (140 + Math.random() * 90),
      vy: 40,
      ttl: 11,
    };
    for (const a of actors) {
      a.mode = "walk";
      a.modeTimer = 6;
    }
    startLoop();
  }

  function step(ts) {
    rafId = null;
    if (!config.enabled || document.hidden) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.08, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;

    const { minX, maxX } = stageBounds();

    // Top fiziği
    if (ball) {
      ball.ttl -= dt;
      ball.vy -= 520 * dt;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      if (ball.y <= 0) {
        ball.y = 0;
        ball.vy = Math.abs(ball.vy) > 45 ? -ball.vy * 0.62 : 0;
        ball.vx *= 0.86;
      }
      if (ball.x < minX) { ball.x = minX; ball.vx = Math.abs(ball.vx) * 0.8; }
      if (ball.x > maxX) { ball.x = maxX; ball.vx = -Math.abs(ball.vx) * 0.8; }
      ball.el.style.transform = `translate3d(${Math.round(ball.x)}px, ${Math.round(-ball.y)}px, 0)`;
      if (ball.ttl <= 0) {
        ball.el.remove();
        ball = null;
      }
    }

    for (const a of actors) {
      // Zıplama fiziği
      if (a.y > 0 || a.vy > 0) {
        a.vy -= 620 * dt;
        a.y += a.vy * dt;
        if (a.y <= 0) { a.y = 0; a.vy = 0; }
      }

      // Top varsa peşinden koş
      if (ball) {
        const dx = ball.x - a.x;
        if (Math.abs(dx) > 16) {
          a.mode = "walk";
          a.dir = dx > 0 ? 1 : -1;
          a.x += a.dir * a.def.speed * 1.65 * dt;
        } else {
          // Topa ulaştı: küçük sıçrama ve topu zıplat!
          a.vy = 140;
          ball.vy = 190;
          ball.vx = (Math.random() < 0.5 ? -1 : 1) * (150 + Math.random() * 80);
          spawnBubble(a.x + 10, 36 + config.scale * 3, "✨", "pet-spark");
        }
      } else {
        a.modeTimer -= dt;
        if (a.modeTimer <= 0) {
          const r = Math.random();
          if (prefersReducedMotion) {
            if (r < 0.65) {
              a.mode = "idle";
              a.modeTimer = 6 + Math.random() * 6;
            } else {
              a.mode = "sleep";
              a.modeTimer = 8 + Math.random() * 6;
              a.sleepBubbleTimer = 2.5;
            }
          } else if (r < 0.58) {
            a.mode = "walk";
            a.modeTimer = 3.5 + Math.random() * 5.5;
            if (Math.random() < 0.45) a.dir = -a.dir;
          } else if (r < 0.84) {
            a.mode = "idle";
            a.modeTimer = 2 + Math.random() * 3.5;
          } else {
            a.mode = "sleep";
            a.modeTimer = 4.5 + Math.random() * 5;
            a.sleepBubbleTimer = 0.6;
          }
        }

        if (a.mode === "walk") {
          a.x += a.dir * a.def.speed * dt;
          if (a.x <= minX) { a.x = minX; a.dir = 1; }
          if (a.x >= maxX) { a.x = maxX; a.dir = -1; }
        } else if (a.mode === "sleep") {
          a.sleepBubbleTimer -= dt;
          if (a.sleepBubbleTimer <= 0) {
            a.sleepBubbleTimer = prefersReducedMotion ? 3.8 : 1.9;
            spawnBubble(a.x + 14, 30 + config.scale * 3, "zZ", "pet-zzz");
          }
        }
      }

      if (a.mode === "walk") {
        a.animTimer += dt;
        const stepPeriod = ball ? 0.16 : 0.24;
        if (a.animTimer >= stepPeriod) {
          a.animTimer = 0;
          a.frameToggle = !a.frameToggle;
        }
      }

      const frame = a.mode === "walk"
        ? (a.frameToggle ? "walk1" : "walk2")
        : a.mode === "sleep"
          ? "sleep"
          : "idle";
      drawActorIfNeeded(a, frame);
    }

    if (actorNeedsFrame()) {
      rafId = requestAnimationFrame(step);
    } else {
      scheduleIdleWake();
    }
  }

  function startLoop() {
    clearWakeTimer();
    if (rafId !== null || !config.enabled || document.hidden) return;
    lastTs = 0;
    rafId = requestAnimationFrame(step);
  }

  function stopLoop() {
    clearWakeTimer();
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function sync() {
    stage.hidden = !config.enabled;
    stopLoop();
    buildActors();
    if (config.enabled && !document.hidden) startLoop();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopLoop();
    else if (config.enabled) startLoop();
  });

  if (reducedMotionMq) {
    const onRmChange = (ev) => {
      prefersReducedMotion = !!ev.matches;
      if (prefersReducedMotion) {
        for (const a of actors) {
          if (a.mode === "walk" && !ball) {
            a.mode = "idle";
            a.modeTimer = 6 + Math.random() * 6;
          }
        }
      }
      if (config.enabled && !document.hidden) startLoop();
    };
    if (typeof reducedMotionMq.addEventListener === "function") {
      reducedMotionMq.addEventListener("change", onRmChange);
    } else if (typeof reducedMotionMq.addListener === "function") {
      reducedMotionMq.addListener(onRmChange);
    }
  }

  window.addEventListener("resize", () => {
    const { minX, maxX } = stageBounds();
    for (const a of actors) {
      const clamped = Math.max(minX, Math.min(maxX, a.x));
      if (clamped !== a.x) {
        a.x = clamped;
        const frame = a.mode === "walk" ? (a.frameToggle ? "walk1" : "walk2") : (a.mode === "sleep" ? "sleep" : "idle");
        drawActorIfNeeded(a, frame);
      }
    }
  });

  sync();

  return {
    defs: PET_DEFS,
    getConfig() {
      return { enabled: config.enabled, active: [...config.active], scale: config.scale };
    },
    setEnabled(on) {
      config.enabled = !!on;
      if (config.enabled && !config.active.length) config.active = ["cat-orange"];
      saveConfig(config);
      sync();
      onChange?.(this.getConfig());
    },
    togglePet(id) {
      if (!PET_BY_ID.has(id)) return;
      const idx = config.active.indexOf(id);
      if (idx !== -1) {
        if (config.active.length === 1) {
          config.active.splice(idx, 1);
          config.enabled = false;
        } else {
          config.active.splice(idx, 1);
        }
      } else {
        config.active.push(id);
        config.enabled = true;
      }
      saveConfig(config);
      sync();
      onChange?.(this.getConfig());
    },
    setScale(scale) {
      config.scale = scale === 4 ? 4 : 3;
      saveConfig(config);
      sync();
      onChange?.(this.getConfig());
    },
    applyConfig(next) {
      if (!next || typeof next !== "object") return;
      const enabled = typeof next.enabled === "boolean" ? next.enabled : config.enabled;
      const active = Array.isArray(next.active)
        ? next.active.filter((id) => PET_BY_ID.has(id))
        : config.active;
      const scale = next.scale === 4 ? 4 : 3;
      const same = enabled === config.enabled && scale === config.scale &&
        active.length === config.active.length && active.every((v, i) => v === config.active[i]);
      if (same) return;
      config.enabled = enabled;
      config.active = active.length ? active : (enabled ? ["cat-orange"] : []);
      config.scale = scale;
      saveConfig(config);
      sync();
    },
    throwBall,
  };
}
