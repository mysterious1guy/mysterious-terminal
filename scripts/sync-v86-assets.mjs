#!/usr/bin/env node
/**
 * Synchronise les binaires v86 WebAssembly dans `public/v86/`.
 * - Copie `v86.wasm` (et `v86-fallback.wasm`) depuis `node_modules/v86/build/`.
 * - Optionnel (`--download-bios`) : télécharge `seabios.bin` et `vgabios.bin`
 *   depuis le dépôt officiel open source `copy/v86` s'ils sont absents.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcDir = path.join(rootDir, "node_modules", "v86", "build");
const outDir = path.join(rootDir, "public", "v86");

fs.mkdirSync(outDir, { recursive: true });

const buildFiles = ["libv86.js", "v86.wasm", "v86-fallback.wasm"];
for (const file of buildFiles) {
  const from = path.join(srcDir, file);
  const to = path.join(outDir, file);
  if (!fs.existsSync(from)) {
    console.warn(`[sync-v86] Introuvable : ${from}`);
    continue;
  }
  fs.copyFileSync(from, to);
  console.log(`[sync-v86] Copié ${file} -> public/v86/${file}`);
}

const downloadBios = process.argv.includes("--download-bios");
const biosFiles = [
  {
    name: "seabios.bin",
    url: "https://raw.githubusercontent.com/copy/v86/master/bios/seabios.bin",
  },
  {
    name: "vgabios.bin",
    url: "https://raw.githubusercontent.com/copy/v86/master/bios/vgabios.bin",
  },
];

for (const bios of biosFiles) {
  const target = path.join(outDir, bios.name);
  if (fs.existsSync(target)) {
    console.log(`[sync-v86] Présent : public/v86/${bios.name}`);
    continue;
  }
  if (!downloadBios) {
    console.log(
      `[sync-v86] Absent : public/v86/${bios.name} (lancez avec --download-bios pour le récupérer)`
    );
    continue;
  }
  const response = await fetch(bios.url);
  if (!response.ok) {
    throw new Error(
      `Échec téléchargement ${bios.name} (${response.status} ${response.statusText})`
    );
  }
  const arrayBuffer = await response.arrayBuffer();
  fs.writeFileSync(target, Buffer.from(arrayBuffer));
  console.log(
    `[sync-v86] Téléchargé ${bios.name} (${arrayBuffer.byteLength} octets)`
  );
}
