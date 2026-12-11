import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

export const historyAsset = "private-history.bin";
export const maxHistoryAssetBytes = 24 * 1024 * 1024; // Workers Static Assets: 25 MiB per file.
const maxDecodedBytes = 128 * 1024 * 1024;
const header = Buffer.from("PASZTRA-HISTORY/1\n");
const nonceBytes = 12;
const tagBytes = 16;
const historyPath = /^(?:(?:air-quality|personal-sensor|bulgaria-energy-mix|sungrow-energy-history|transport-timetable|weather-city-conditions)|govee\/[a-f0-9]{64}|sungrow-days\/\d{4}-\d{2}-\d{2})\.json$/;

export function historyKey(raw = process.env.PASZTRA_HISTORY_KEY) {
  const encoded = raw?.trim();
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded) || Buffer.from(encoded, "base64").length !== 32) {
    throw new Error("A PASZTRA_HISTORY_KEY hiányzik vagy nem 32 véletlen bájt Base64 formátumban.");
  }
  return Buffer.from(encoded, "base64");
}

async function findHistory(directory, prefix = "") {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const files = [];
  for (const entry of entries) {
    const path = `${prefix}${entry.name}`;
    if (entry.isFile() && historyPath.test(path)) files.push([path, await readFile(resolve(directory, entry.name), "utf8")]);
    else if (!prefix && entry.isDirectory() && ["govee", "sungrow-days"].includes(entry.name)) {
      files.push(...await findHistory(resolve(directory, entry.name), `${path}/`));
    }
  }
  return files;
}

export async function sealHistory(directory, key) {
  const plaintext = Buffer.from(JSON.stringify(await findHistory(directory)));
  if (plaintext.length > maxDecodedBytes) throw new Error("A mérési előzmények csomagja túl nagy.");
  const compressed = gzipSync(plaintext);
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const bytes = Buffer.concat([header, nonce, cipher.getAuthTag(), ciphertext]);
  if (bytes.length > maxHistoryAssetBytes) throw new Error("A titkosított mérési előzmények túllépik a Workers fájlméretkorlátját.");
  return bytes;
}

export async function restoreHistory(directory, bytes, key) {
  const nonceEnd = header.length + nonceBytes;
  const tagEnd = nonceEnd + tagBytes;
  if (bytes.length <= tagEnd || bytes.length > maxHistoryAssetBytes || !bytes.subarray(0, header.length).equals(header)) {
    throw new Error("Érvénytelen titkosított mérési csomag.");
  }
  let files;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(header.length, nonceEnd))
      .setAAD(header).setAuthTag(bytes.subarray(nonceEnd, tagEnd));
    const compressed = Buffer.concat([decipher.update(bytes.subarray(tagEnd)), decipher.final()]);
    files = JSON.parse(gunzipSync(compressed, { maxOutputLength: maxDecodedBytes }).toString("utf8"));
  } catch {
    throw new Error("A mérési csomag nem fejthető vissza: hibás kulcs vagy sérült csomag.");
  }
  const seen = new Set();
  if (!Array.isArray(files)) throw new Error("Érvénytelen mérési csomag.");
  try {
    for (const file of files) {
      if (!Array.isArray(file) || file.length !== 2 || typeof file[0] !== "string" || !historyPath.test(file[0])
        || typeof file[1] !== "string" || seen.has(file[0])) throw new Error();
      JSON.parse(file[1]);
      seen.add(file[0]);
    }
  } catch {
    throw new Error("Érvénytelen adatfájl a mérési csomagban.");
  }
  // Validate and authenticate the complete snapshot before restoring any file.
  for (const [path, content] of files) {
    const target = resolve(directory, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}
