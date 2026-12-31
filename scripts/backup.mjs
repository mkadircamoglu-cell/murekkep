#!/usr/bin/env node
/**
 * Mürekkep Çift Repolu GitHub Yedekleme Sistemi
 *
 * - Kişisel kasa (vault/) -> PRIVATE GitHub reposu (kendi .git deposu)
 * - Uygulama kodu (root)  -> PUBLIC  GitHub reposu (kök .git deposu)
 *
 * Kullanım:
 *   npm run backup -- "<mesaj>"        (hem kasa hem kod)
 *   npm run backup:vault -- "<mesaj>"  (yalnız kişisel kasa -> private)
 *   npm run backup:code -- "<mesaj>"   (yalnız uygulama kodu -> public, test kapılı)
 *   npm run backup:status              (iki reponun canlı durumu)
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const VAULT_DIR = path.join(ROOT_DIR, "vault");

const SECRET_FILE_RE = /(^|\/)(\.env(\..+)?|id_rsa.*|id_ed25519.*|.*\.(pem|key|p12|pfx))$/i;
const SECRET_CONTENT_PATTERNS = [
  { name: "Private Key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: "GitHub Token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}\b/ },
  { name: "GitHub Fine-Grained Token", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: "OpenAI/Anthropic Key", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/ },
  { name: "AWS Access Key", re: /\bAKIA[0-9A-Z]{16}\b/ },
];
const PRIVATE_TAG_RE = /(^|\s)#(ozel|private)\b/i;

function git(cwd, args, opts = {}) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: opts.inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

function tryGit(cwd, args) {
  try {
    return { ok: true, out: git(cwd, args).trim() };
  } catch (err) {
    return {
      ok: false,
      out: (err.stdout || "").toString().trim(),
      err: (err.stderr || err.message || "").toString().trim(),
    };
  }
}

function localTimestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function listChangedFiles(cwd) {
  const raw = git(cwd, ["status", "--porcelain", "-uall", "-z"]);
  if (!raw) return [];
  const entries = raw.split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (status.startsWith("R") || status.startsWith("C")) {
      // Rename/copy has an extra NUL-separated path right after
      i++;
    }
    if (filePath) files.push({ status, path: filePath });
  }
  return files;
}

function scanSafety(cwd, files, { isPublic }) {
  const issues = [];
  for (const item of files) {
    const rel = item.path.replace(/\\/g, "/");
    if (item.status.includes("D")) continue; // silinen dosya içeriği taranmaz

    if (isPublic && (rel === "vault" || rel.startsWith("vault/") || rel.startsWith("vaults/") || rel.startsWith(".archive/"))) {
      issues.push(`Public repoya kişisel/arşiv yolu giremez: ${rel}`);
      continue;
    }

    if (SECRET_FILE_RE.test(rel)) {
      issues.push(`Hassas dosya adı engellendi: ${rel}`);
      continue;
    }

    const abs = path.join(cwd, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size === 0 || stat.size > 2 * 1024 * 1024) continue;

    // İkili dosyaları atla
    const ext = path.extname(rel).toLowerCase();
    if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".webm", ".mp3", ".ogg", ".wav", ".pdf", ".woff2", ".woff", ".ico"].includes(ext)) {
      continue;
    }

    let text;
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue;

    for (const pat of SECRET_CONTENT_PATTERNS) {
      if (pat.re.test(text)) {
        issues.push(`Sır şüphesi (${pat.name}) tespit edildi: ${rel}`);
      }
    }

    if (ext === ".md" && PRIVATE_TAG_RE.test(text)) {
      issues.push(`#ozel/#private etiketli not dışarı yüklenemez: ${rel}`);
    }
  }
  return issues;
}

function normalizeRemoteUrl(url) {
  return String(url || "").trim().toLowerCase().replace(/\.git$/, "").replace(/^ssh:\/\/git@/, "git@");
}

function verifyRepoRemote(cwd, otherCwd, label) {
  if (!fs.existsSync(path.join(cwd, ".git"))) {
    throw new Error(`${label} için .git deposu bulunamadı (${cwd}).`);
  }
  const rem = tryGit(cwd, ["remote", "get-url", "origin"]);
  if (!rem.ok || !rem.out) {
    throw new Error(`${label} için 'origin' uzak reposu tanımlı değil.`);
  }
  if (otherCwd && fs.existsSync(path.join(otherCwd, ".git"))) {
    const otherRem = tryGit(otherCwd, ["remote", "get-url", "origin"]);
    if (otherRem.ok && otherRem.out && normalizeRemoteUrl(otherRem.out) === normalizeRemoteUrl(rem.out)) {
      throw new Error(`GÜVENLİK ENGELİ: Kasa ve kod repoları aynı remote adresine (${rem.out}) bağlı olamaz!`);
    }
  }
  return rem.out;
}

function hasCommits(cwd) {
  return tryGit(cwd, ["rev-parse", "--verify", "HEAD"]).ok;
}

function currentBranch(cwd) {
  const res = tryGit(cwd, ["symbolic-ref", "--short", "HEAD"]);
  return res.ok && res.out ? res.out : "main";
}

function pushRepo(cwd, { label, isPublic, otherCwd, message, runTests = false }) {
  const remoteUrl = verifyRepoRemote(cwd, otherCwd, label);
  const changed = listChangedFiles(cwd);

  if (changed.length === 0) {
    // Yerel commit olup da henüz push edilmemiş mi kontrol et
    const branch = currentBranch(cwd);
    const ahead = tryGit(cwd, ["rev-list", "--count", `origin/${branch}..HEAD`]);
    if (ahead.ok && Number(ahead.out) > 0) {
      console.log(`[${label}] ${ahead.out} bekleyen commit gönderiliyor -> ${remoteUrl}`);
      git(cwd, ["push", "-u", "origin", branch], { inherit: true });
      return { status: "pushed_existing", count: Number(ahead.out), remoteUrl };
    }
    console.log(`[${label}] Değişiklik yok, güncel (${remoteUrl}).`);
    return { status: "clean", count: 0, remoteUrl };
  }

  const safetyIssues = scanSafety(cwd, changed, { isPublic });
  if (safetyIssues.length > 0) {
    console.error(`\n[${label}] GÜVENLİK KONTROLÜ BAŞARISIZ — push iptal edildi:`);
    for (const issue of safetyIssues) console.error(`  - ${issue}`);
    process.exit(2);
  }

  if (runTests) {
    console.log(`[${label}] Public push öncesi test paketi çalıştırılıyor...`);
    execFileSync("npm", ["test"], { cwd: ROOT_DIR, stdio: "inherit" });
  }

  git(cwd, ["add", "-A"]);

  // Staged diff gerçekten boş değilse commit al
  const diffCheck = tryGit(cwd, ["diff", "--cached", "--quiet"]);
  if (!diffCheck.ok) {
    const commitMsg = message || `${label}: yedek (${localTimestamp()})`;
    git(cwd, ["commit", "-m", commitMsg], { inherit: true });
  }

  const branch = currentBranch(cwd);
  // Uzak dal varsa rebase ile çakışmasız hizala
  const lsRemote = tryGit(cwd, ["ls-remote", "--heads", "origin", branch]);
  if (lsRemote.ok && lsRemote.out) {
    const pullRes = tryGit(cwd, ["pull", "--rebase", "--autostash", "origin", branch]);
    if (!pullRes.ok) {
      throw new Error(`[${label}] git pull --rebase başarısız: ${pullRes.err}`);
    }
  }

  console.log(`[${label}] GitHub'a gönderiliyor -> ${remoteUrl} (${branch})`);
  git(cwd, ["push", "-u", "origin", branch], { inherit: true });
  return { status: "pushed", count: changed.length, remoteUrl };
}

function showStatus() {
  const sections = [
    { label: "Kasa (PRIVATE)", cwd: VAULT_DIR },
    { label: "Kod  (PUBLIC) ", cwd: ROOT_DIR },
  ];
  for (const s of sections) {
    console.log(`\n=== ${s.label} ===`);
    if (!fs.existsSync(path.join(s.cwd, ".git"))) {
      console.log(`  Durum  : .git yok (${s.cwd})`);
      continue;
    }
    const rem = tryGit(s.cwd, ["remote", "get-url", "origin"]);
    const last = hasCommits(s.cwd)
      ? tryGit(s.cwd, ["log", "-1", "--pretty=format:%h · %ci · %s"]).out
      : "(henüz commit yok)";
    const changed = listChangedFiles(s.cwd);
    console.log(`  Remote : ${rem.ok ? rem.out : "(yok)"}`);
    console.log(`  Son    : ${last}`);
    console.log(`  Bekleyen: ${changed.length} dosya`);
    for (const c of changed.slice(0, 12)) {
      console.log(`    ${c.status} ${c.path}`);
    }
    if (changed.length > 12) console.log(`    ... ve ${changed.length - 12} dosya daha`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const cmd = (args[0] || "all").toLowerCase();
  const rest = args.slice(1).filter((a) => a !== "--skip-tests");
  const skipTests = args.includes("--skip-tests");
  const customMsg = rest.join(" ").trim();

  if (cmd === "status" || cmd === "info") {
    showStatus();
    return;
  }

  if (cmd === "vault") {
    pushRepo(VAULT_DIR, {
      label: "kasa",
      isPublic: false,
      otherCwd: ROOT_DIR,
      message: customMsg || `kasa yedeği (${localTimestamp()})`,
      runTests: false,
    });
    return;
  }

  if (cmd === "code") {
    pushRepo(ROOT_DIR, {
      label: "kod",
      isPublic: true,
      otherCwd: VAULT_DIR,
      message: customMsg || `kod güncellemesi (${localTimestamp()})`,
      runTests: !skipTests,
    });
    return;
  }

  if (cmd === "all") {
    pushRepo(VAULT_DIR, {
      label: "kasa",
      isPublic: false,
      otherCwd: ROOT_DIR,
      message: customMsg ? `kasa: ${customMsg}` : `kasa yedeği (${localTimestamp()})`,
      runTests: false,
    });
    pushRepo(ROOT_DIR, {
      label: "kod",
      isPublic: true,
      otherCwd: VAULT_DIR,
      message: customMsg || `kod güncellemesi (${localTimestamp()})`,
      runTests: !skipTests,
    });
    return;
  }

  // `npm run backup -- "açıklama"` şeklinde ilk argüman doğrudan mesaj verilmişse 'all' olarak çalıştır
  const fullMsg = args.filter((a) => a !== "--skip-tests").join(" ").trim();
  pushRepo(VAULT_DIR, {
    label: "kasa",
    isPublic: false,
    otherCwd: ROOT_DIR,
    message: fullMsg ? `kasa: ${fullMsg}` : `kasa yedeği (${localTimestamp()})`,
    runTests: false,
  });
  pushRepo(ROOT_DIR, {
    label: "kod",
    isPublic: true,
    otherCwd: VAULT_DIR,
    message: fullMsg || `kod güncellemesi (${localTimestamp()})`,
    runTests: !skipTests,
  });
}

try {
  main();
} catch (err) {
  console.error(`\n[backup] HATA: ${err.message}`);
  process.exit(1);
}
