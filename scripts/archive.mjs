#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = process.env.MUREKKEP_ARCHIVE_ROOT
  ? path.resolve(process.env.MUREKKEP_ARCHIVE_ROOT)
  : path.resolve(__dirname, "..");
const ARCHIVE_DIR = path.join(ROOT_DIR, ".archive");
const ARCHIVE_FILE = path.join(ARCHIVE_DIR, "murekkep-latest.tar.gz");
const META_FILE = path.join(ARCHIVE_DIR, "meta.json");
const HISTORY_DIR = path.join(ARCHIVE_DIR, "history");
const MAX_CODE_BACKUPS = 5;
const CODE_BACKUP_RE = /^code-(\d{8}-\d{6})(?:_(\d+))?\.tar\.gz$/;
const CODE_EXCLUDES = [
  "--anchored",
  "--exclude=./.archive",
  "--exclude=./node_modules",
  "--exclude=./vault",
  "--exclude=./vaults",
  "--exclude=./.murekkep",
];
const RESTORE_CODE_EXCLUDES = [
  "--anchored",
  "--exclude=./.archive",
  "--exclude=.archive",
  "--exclude=./vault",
  "--exclude=vault",
  "--exclude=./vaults",
  "--exclude=vaults",
  "--exclude=./.murekkep",
  "--exclude=.murekkep",
];
const PROTECTED_TOP_DIRS = new Set([".archive", "vault", "vaults", ".murekkep"]);

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function atomicWriteJson(filePath, data) {
  const tmp = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* yoksay */ }
    throw err;
  }
}

function listArchiveEntries(tarPath) {
  const out = execFileSync("tar", ["-tzf", tarPath], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split("\n").map((s) => s.trim()).filter(Boolean);
}

function formatCodeBackupTimestamp(date = new Date()) {
  const pad2 = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `-${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}`
  );
}

function parseCodeBackupName(fileName) {
  const match = CODE_BACKUP_RE.exec(fileName);
  if (!match) return null;
  return {
    timestamp: match[1],
    seq: match[2] ? Number(match[2]) : 0,
  };
}

function nextCodeBackupPath(date = new Date()) {
  const base = `code-${formatCodeBackupTimestamp(date)}`;
  const primary = path.join(HISTORY_DIR, `${base}.tar.gz`);
  if (!fs.existsSync(primary)) return primary;
  let seq = 1;
  while (true) {
    const candidate = path.join(HISTORY_DIR, `${base}_${String(seq).padStart(3, "0")}.tar.gz`);
    if (!fs.existsSync(candidate)) return candidate;
    seq++;
  }
}

function listCodeBackups() {
  if (!fs.existsSync(HISTORY_DIR)) return [];
  const items = [];
  for (const name of fs.readdirSync(HISTORY_DIR)) {
    const parsed = parseCodeBackupName(name);
    if (!parsed) continue;
    const fullPath = path.join(HISTORY_DIR, name);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    items.push({
      name,
      fullPath,
      timestamp: parsed.timestamp,
      seq: parsed.seq,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      mtimeIso: stat.mtime.toISOString(),
    });
  }
  items.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? 1 : -1;
    if (a.seq !== b.seq) return b.seq - a.seq;
    if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.name < b.name ? 1 : a.name > b.name ? -1 : 0;
  });
  return items;
}

function rotateCodeBackups(keepCount = MAX_CODE_BACKUPS) {
  const backups = listCodeBackups();
  const toDelete = backups.slice(keepCount);
  const deleted = [];
  for (const item of toDelete) {
    fs.unlinkSync(item.fullPath);
    deleted.push(item.name);
  }
  return deleted;
}

function isExcludedForCodeOnly(entry) {
  const normalized = entry.replace(/^\.\//, "");
  if (!normalized || normalized === ".") return false;
  const firstSegment = normalized.split("/")[0];
  return PROTECTED_TOP_DIRS.has(firstSegment);
}

function saveArchive(reason) {
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  const suffix = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  const tmpArchive = path.join(ARCHIVE_DIR, `.murekkep-latest.tar.gz.tmp-${suffix}`);
  const tmpCodeArchive = path.join(HISTORY_DIR, `.code-tmp-${suffix}`);

  try {
    execFileSync(
      "tar",
      [
        "-czf",
        tmpArchive,
        "--exclude=./.archive",
        "--exclude=./node_modules",
        "-C",
        ROOT_DIR,
        ".",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    execFileSync(
      "tar",
      [
        "-czf",
        tmpCodeArchive,
        ...CODE_EXCLUDES,
        "-C",
        ROOT_DIR,
        ".",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    // Her iki arşivin bütünlüğünü doğrula
    const entries = listArchiveEntries(tmpArchive);
    const fileEntries = entries.filter((e) => !e.endsWith("/"));
    const vaultFiles = fileEntries.filter((e) => e.startsWith("./vault/") || e.startsWith("vault/"));
    const stat = fs.statSync(tmpArchive);
    const sha256 = sha256File(tmpArchive);

    const codeEntries = listArchiveEntries(tmpCodeArchive);
    const codeFileEntries = codeEntries.filter((e) => !e.endsWith("/"));
    const codeStat = fs.statSync(tmpCodeArchive);
    const codeSha256 = sha256File(tmpCodeArchive);

    const now = new Date();
    const codeArchivePath = nextCodeBackupPath(now);

    fs.renameSync(tmpArchive, ARCHIVE_FILE);
    fs.renameSync(tmpCodeArchive, codeArchivePath);

    const deleted = rotateCodeBackups(MAX_CODE_BACKUPS);
    const remainingCodeBackups = listCodeBackups();

    const meta = {
      updatedAt: now.toISOString(),
      reason: String(reason || "Güncelleme öncesi otomatik arşiv").trim(),
      archiveFile: path.relative(ROOT_DIR, ARCHIVE_FILE),
      fileCount: fileEntries.length,
      vaultFileCount: vaultFiles.length,
      sizeBytes: stat.size,
      sha256,
      latestCodeBackup: {
        file: path.relative(ROOT_DIR, codeArchivePath),
        fileName: path.basename(codeArchivePath),
        fileCount: codeFileEntries.length,
        sizeBytes: codeStat.size,
        sha256: codeSha256,
        createdAt: now.toISOString(),
      },
    };
    atomicWriteJson(META_FILE, meta);

    console.log(`Arşiv güncellendi: ${meta.archiveFile}`);
    console.log(`  Tarih      : ${meta.updatedAt}`);
    console.log(`  Açıklama   : ${meta.reason}`);
    console.log(`  Dosyalar   : ${meta.fileCount} toplam (${meta.vaultFileCount} kasa içeriği)`);
    console.log(`  Boyut      : ${formatBytes(meta.sizeBytes)}`);
    console.log(`  SHA-256    : ${meta.sha256.slice(0, 16)}…`);
    console.log(`Kod yedeği kaydedildi: ${meta.latestCodeBackup.file}`);
    console.log(`  Dosyalar   : ${meta.latestCodeBackup.fileCount} kod dosyası`);
    console.log(`  Boyut      : ${formatBytes(meta.latestCodeBackup.sizeBytes)}`);
    console.log(`  Rotasyon   : ${remainingCodeBackups.length}/${MAX_CODE_BACKUPS} yedek tutuluyor`);
    if (deleted.length > 0) {
      console.log(`  Silinen    : ${deleted.length} eski yedek (${deleted.join(", ")})`);
    }
  } catch (err) {
    try { fs.unlinkSync(tmpArchive); } catch { /* yoksay */ }
    try { fs.unlinkSync(tmpCodeArchive); } catch { /* yoksay */ }
    throw err;
  }
}

function readMeta() {
  if (!fs.existsSync(META_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(META_FILE, "utf8"));
  } catch {
    return null;
  }
}

function printCodeRotationInfo() {
  const backups = listCodeBackups();
  console.log(`Kod yedekleri : ${backups.length}/${MAX_CODE_BACKUPS}`);
  if (backups.length === 0) {
    console.log("  En son      : yok");
    return;
  }
  const latest = backups[0];
  console.log(`  En son      : ${latest.name}`);
  console.log(`  Boyut       : ${formatBytes(latest.sizeBytes)}`);
  console.log(`  Tarih       : ${latest.mtimeIso}`);
}

function showInfo() {
  if (!fs.existsSync(ARCHIVE_FILE)) {
    console.log("Henüz kayıtlı bir arşiv yok.");
    printCodeRotationInfo();
    process.exit(1);
  }
  const stat = fs.statSync(ARCHIVE_FILE);
  const meta = readMeta();
  const actualSha = sha256File(ARCHIVE_FILE);
  const integrityOk = !meta?.sha256 || meta.sha256 === actualSha;

  console.log(`Arşiv dosyası : ${path.relative(ROOT_DIR, ARCHIVE_FILE)}`);
  if (meta?.updatedAt) console.log(`  Tarih       : ${meta.updatedAt}`);
  if (meta?.reason) console.log(`  Açıklama    : ${meta.reason}`);
  if (meta?.fileCount != null) {
    console.log(`  Dosyalar    : ${meta.fileCount} toplam (${meta.vaultFileCount ?? "?"} kasa içeriği)`);
  }
  console.log(`  Boyut       : ${formatBytes(stat.size)}`);
  console.log(`  Bütünlük    : ${integrityOk ? "DOĞRULANDI" : "UYUŞMUYOR!"}`);
  printCodeRotationInfo();
  if (!integrityOk) process.exit(1);
}

function resolveCodeBackupFile(fileArg) {
  let candidate;
  if (fileArg === path.basename(fileArg)) {
    if (fileArg === "." || fileArg === "..") {
      console.error(`Geçersiz kod yedeği dosya adı: ${fileArg}`);
      process.exit(1);
    }
    candidate = path.join(HISTORY_DIR, fileArg);
  } else if (path.isAbsolute(fileArg)) {
    candidate = fileArg;
  } else {
    candidate = path.resolve(ROOT_DIR, fileArg);
    if (!fs.existsSync(candidate)) {
      candidate = path.resolve(process.cwd(), fileArg);
    }
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    console.error("Belirtilen kod yedeği bulunamadı:", fileArg);
    process.exit(1);
  }
  return candidate;
}

function restoreCodeOnly(confirmed, fileArg) {
  let sourcePath;
  let sourceKind;
  if (fileArg) {
    sourcePath = resolveCodeBackupFile(fileArg);
    sourceKind = "file";
  } else {
    const backups = listCodeBackups();
    if (backups.length > 0) {
      sourcePath = backups[0].fullPath;
      sourceKind = "history";
    } else if (fs.existsSync(ARCHIVE_FILE)) {
      const meta = readMeta();
      const actualSha = sha256File(ARCHIVE_FILE);
      if (meta?.sha256 && meta.sha256 !== actualSha) {
        console.error("Arşiv bütünlük doğrulaması başarısız (SHA-256 uyuşmuyor). Geri yükleme iptal edildi.");
        process.exit(1);
      }
      sourcePath = ARCHIVE_FILE;
      sourceKind = "fallback";
    } else {
      console.error("Geri yüklenecek kod yedeği veya tam arşiv bulunamadı.");
      process.exit(1);
    }
  }

  const entries = listArchiveEntries(sourcePath);
  const codeFileCount = entries.filter((e) => !e.endsWith("/") && !isExcludedForCodeOnly(e)).length;
  const displayPath = sourcePath.startsWith(ROOT_DIR + path.sep)
    ? path.relative(ROOT_DIR, sourcePath)
    : sourcePath;

  if (!confirmed) {
    console.log("Geri yüklemeye hazır kod yedeği (--code-only):");
    console.log(`  Kaynak   : ${displayPath}${sourceKind === "fallback" ? " (tam arşivden kod dışındaki klasörler hariç)" : ""}`);
    console.log(`  Dosyalar : ${codeFileCount} kod dosyası (vault/ korunur)`);
    console.log("\nGeri yüklemeyi onaylamak için çalıştırın:");
    const fileSuffix = fileArg ? ` --file ${fileArg}` : "";
    console.log(`  npm run archive:restore -- --code-only${fileSuffix} --yes`);
    return;
  }

  execFileSync(
    "tar",
    ["-xzf", sourcePath, ...RESTORE_CODE_EXCLUDES, "-C", ROOT_DIR],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  console.log(`Kod yedeği başarıyla geri yüklendi (${codeFileCount} dosya, kaynak: ${displayPath}).`);
  console.log("Kasa verileri (vault/, vaults/, .murekkep/) korunmuştur.");
}

function restoreArchive(confirmed, options = {}) {
  if (options.codeOnly) {
    restoreCodeOnly(confirmed, options.fileArg || null);
    return;
  }

  if (!fs.existsSync(ARCHIVE_FILE)) {
    console.error("Geri yüklenecek arşiv bulunamadı:", ARCHIVE_FILE);
    process.exit(1);
  }
  const meta = readMeta();
  const actualSha = sha256File(ARCHIVE_FILE);
  if (meta?.sha256 && meta.sha256 !== actualSha) {
    console.error("Arşiv bütünlük doğrulaması başarısız (SHA-256 uyuşmuyor). Geri yükleme iptal edildi.");
    process.exit(1);
  }

  // Arşivi açmadan önce okunabilirliğini doğrula
  const entries = listArchiveEntries(ARCHIVE_FILE);
  const fileCount = entries.filter((e) => !e.endsWith("/")).length;

  if (!confirmed) {
    console.log("Geri yüklemeye hazır arşiv:");
    if (meta?.updatedAt) console.log(`  Tarih    : ${meta.updatedAt}`);
    if (meta?.reason) console.log(`  Açıklama : ${meta.reason}`);
    console.log(`  Dosyalar : ${fileCount}`);
    console.log("\nGeri yüklemeyi onaylamak için çalıştırın:");
    console.log("  npm run archive:restore -- --yes");
    return;
  }

  execFileSync(
    "tar",
    ["-xzf", ARCHIVE_FILE, "--exclude=./.archive", "-C", ROOT_DIR],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  console.log(`Arşiv başarıyla geri yüklendi (${fileCount} dosya).`);
}

function printUsage() {
  console.log("Kullanım:");
  console.log("  node scripts/archive.mjs save <açıklama>");
  console.log("  node scripts/archive.mjs info");
  console.log("  node scripts/archive.mjs restore --yes");
  console.log("  node scripts/archive.mjs restore --code-only --yes [--file <ad>]");
  console.log("  node scripts/archive.mjs --help");
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--help" || args[0] === "-h" || args[0] === "help") {
    printUsage();
    return;
  }
  if (args[0] && args[0].startsWith("-")) {
    console.error(`Bilinmeyen seçenek: ${args[0]}`);
    printUsage();
    process.exit(1);
  }
  const cmd = args[0] || "save";
  const rest = args[0] ? args.slice(1) : [];

  if (cmd === "save") {
    const reason = rest.join(" ").trim();
    saveArchive(reason);
  } else if (cmd === "info") {
    showInfo();
  } else if (cmd === "restore") {
    let confirmed = false;
    let codeOnly = false;
    let fileArg = null;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--yes" || arg === "-y") {
        confirmed = true;
      } else if (arg === "--code-only") {
        codeOnly = true;
      } else if (arg === "--file") {
        const next = rest[i + 1];
        if (!next) {
          console.error("--file parametresi için bir dosya adı belirtilmelidir.");
          process.exit(1);
        }
        fileArg = next;
        i++;
      } else if (arg.startsWith("--file=")) {
        const val = arg.slice("--file=".length);
        if (!val) {
          console.error("--file parametresi için bir dosya adı belirtilmelidir.");
          process.exit(1);
        }
        fileArg = val;
      } else {
        console.error(`Bilinmeyen restore seçeneği: ${arg}`);
        printUsage();
        process.exit(1);
      }
    }
    if (fileArg && !codeOnly) {
      console.error("--file seçeneği yalnızca --code-only ile birlikte kullanılabilir.");
      process.exit(1);
    }
    restoreArchive(confirmed, { codeOnly, fileArg });
  } else {
    console.error(`Bilinmeyen komut: ${cmd}`);
    printUsage();
    process.exit(1);
  }
}

try {
  main();
} catch (err) {
  console.error("Arşiv hatası:", err?.message || err);
  process.exit(1);
}
