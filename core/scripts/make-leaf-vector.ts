// File fully Ai generated.
//
// Builds the shared test vector once and saves it to core/test-vectors/leaf.json.
// The contract tests, core/ and later the browser all check against these exact
// bytes. The secrets are random, so a re-run changes every value: it refuses to
// overwrite an existing vector unless you pass --force.
//
// Run from the repo root: pnpm exec tsx core/scripts/make-leaf-vector.ts

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { keccak256, stringToHex } from "viem";
import { makeBatch } from "../../contracts/test/helpers/batch.js";

const outDir = new URL("../test-vectors/", import.meta.url);
const outFile = new URL("leaf.json", outDir);

if (existsSync(outFile) && !process.argv.includes("--force")) {
  console.error(
    `${outFile.pathname} already exists. Pass --force to replace it.`,
  );
  process.exit(1);
}

const sku = "OIL-10W40-1L";
const count = 3;
// A middle leaf, so the proof is not the trivial edge case
const unitIndex = 1;

const batchId = keccak256(stringToHex("VECTOR-BATCH-01"));
const { root, tree, units } = makeBatch(batchId, count);
const unit = units[unitIndex];

const vector = {
  batchId,
  unitId: unitIndex,
  secret: unit.secret,
  secretHash: unit.secretHash,
  leaf: tree.leafHash([batchId, unit.unitId, unit.secretHash]),
  root,
  proof: tree.getProof(unitIndex),
  count,
  sku,
  skuHex: stringToHex(sku, { size: 20 }),
};

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, JSON.stringify(vector, null, 2) + "\n");
console.log(`Wrote ${outFile.pathname}`);
