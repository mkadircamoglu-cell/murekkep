#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ARCHIVE_DIR = path.join(ROOT_DIR, ".archive");
const ARCHIVE_FILE = path.join(ARCHIVE_DIR, "murekkep-latest.tar.gz");
const META_FILE = path.join(ARCHIVE_DIR, "meta.json");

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

function saveArchive(reason) {
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  const tmpArchive = path.join(
    ARCHIVE_DIR,
    `.murekkep-latest.tar.gz.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`,
  );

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

    // Arşiv bütünlüğünü doğrula
    const entries = listArchiveEntries(tmpArchive);
    const fileEntries = entries.filter((e) => !e.endsWith("/"));
    const vaultFiles = fileEntries.filter((e) => e.startsWith("./vault/") || e.startsWith("vault/"));
    const stat = fs.statSync(tmpArchive);
    const sha256 = sha256File(tmpArchive);

    fs.renameSync(tmpArchive, ARCHIVE_FILE);

    const meta = {
      updatedAt: new Date().toISOString(),
      reason: String(reason || "Güncelleme öncesi otomatik arşiv").trim(),
      archiveFile: path.relative(ROOT_DIR, ARCHIVE_FILE),
      fileCount: fileEntries.length,
      vaultFileCount: vaultFiles.length,
      sizeBytes: stat.size,
      sha256,
    };
    atomicWriteJson(META_FILE, meta);

    console.log(`Arşiv güncellendi: ${meta.archiveFile}`);
    console.log(`  Tarih      : ${meta.updatedAt}`);
    console.log(`  Açıklama   : ${meta.reason}`);
    console.log(`  Dosyalar   : ${meta.fileCount} toplam (${meta.vaultFileCount} kasa içeriği)`);
    console.log(`  Boyut      : ${formatBytes(meta.sizeBytes)}`);
    console.log(`  SHA-256    : ${meta.sha256.slice(0, 16)}…`);
  } catch (err) {
    try { fs.unlinkSync(tmpArchive); } catch { /* yoksay */ }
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

function showInfo() {
  if (!fs.existsSync(ARCHIVE_FILE)) {
    console.log("Henüz kayıtlı bir arşiv yok.");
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
  if (!integrityOk) process.exit(1);
}

function restoreArchive(confirmed) {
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

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith("-") ? args[0] : "save";
  const rest = cmd === args[0] ? args.slice(1) : args;

  if (cmd === "save") {
    const reason = rest.join(" ").trim();
    saveArchive(reason);
  } else if (cmd === "info") {
    showInfo();
  } else if (cmd === "restore") {
    const confirmed = rest.includes("--yes") || rest.includes("-y");
    restoreArchive(confirmed);
  } else {
    console.error(`Bilinmeyen komut: ${cmd}`);
    console.error("Kullanım: node scripts/archive.mjs [save <açıklama> | info | restore --yes]");
    process.exit(1);
  }
}

try {
  main();
} catch (err) {
  console.error("Arşiv hatası:", err?.message || err);
  process.exit(1);
}
