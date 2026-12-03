// core/src/db.server.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";

// Point the database at a throwaway file BEFORE db.server.ts is imported,
// so the tests never touch your real data/oilseal.sqlite.
const dbFile = join(
  tmpdir(),
  `oilseal-test-${process.pid}-${Date.now()}.sqlite`,
);
process.env.OILSEAL_DB_PATH = dbFile;

// Dynamic imports on purpose: a normal top-level `import` would run first.
const {
  db,
  saveProduct,
  getProductName,
  saveBatch,
  markRegistered,
  getBatch,
  listBatches,
} = await import("./db.server.ts");
const { buildBatch } = await import("./batch.ts");
const { treeToJson } = await import("./batch.ts");

const SKU = "OIL-10W40-1L";
const NAME = "SAE 10W-40, 1 L";

after(() => {
  db.close();
  for (const suffix of ["", "-wal", "-shm"])
    rmSync(dbFile + suffix, { force: true });
});

test("saves one product and reads its name by SKU", () => {
  saveProduct(SKU, NAME);
  assert.equal(getProductName(SKU), NAME);
  assert.equal(getProductName("UNKNOWN-SKU"), undefined);

  // one SKU has one name: saving again replaces it
  saveProduct(SKU, "SAE 10W-40, 1 Litre");
  assert.equal(getProductName(SKU), "SAE 10W-40, 1 Litre");
  saveProduct(SKU, NAME); // restore for the tests below
});

test("saves a 10,000-unit tree for two chain IDs and reads both back", () => {
  saveProduct(SKU, NAME);
  const { batchId, root, tree, units } = buildBatch({
    batchNo: "JKT-2026-12-001",
    count: 10_000,
    sku: SKU,
  });
  const treeJson = treeToJson(tree);

  for (const chainId of [31337, 11155111]) {
    saveBatch({
      chainId,
      batchId,
      batchNo: "JKT-2026-12-001",
      sku: SKU,
      count: 10_000,
      root,
      treeJson,
    });
  }

  for (const chainId of [31337, 11155111]) {
    const b = getBatch(chainId, batchId);
    assert.ok(b, `batch missing on chain ${chainId}`);
    assert.equal(b.chainId, chainId);
    assert.equal(b.count, 10_000);
    assert.equal(b.sku, SKU);
    assert.equal(b.root, root);
    assert.equal(b.status, "pending");
    assert.equal(b.treeJson, treeJson); // stored and returned byte for byte

    // the stored JSON is still a usable tree: same root, proofs verify
    const loaded = StandardMerkleTree.load(JSON.parse(b.treeJson));
    assert.equal(loaded.root, root);
    assert.ok(loaded.verify(0, loaded.getProof(0)));
  }

  // no secrets in the database: only hashes are stored
  assert.ok(!treeJson.includes(units[0].secret.slice(2)));
  assert.equal(listBatches(31337).length, 1);
  assert.equal(listBatches(11155111).length, 1);
});

test("markRegistered only changes its own chain, and registered batches are protected", () => {
  const small = buildBatch({ batchNo: "JKT-2026-12-002", count: 3, sku: SKU });
  const treeJson = treeToJson(small.tree);
  const base = {
    batchId: small.batchId,
    batchNo: "JKT-2026-12-002",
    sku: SKU,
    count: 3,
    root: small.root,
    treeJson,
  };
  saveBatch({ chainId: 31337, ...base });
  saveBatch({ chainId: 11155111, ...base });
  markRegistered({
    chainId: 31337,
    batchId: small.batchId,
    txHash: "0xFEED",
    registeredBlock: 7n,
    factoryAddress: "0x1",
  });

  const done = getBatch(31337, small.batchId);
  assert.equal(done?.status, "registered");
  assert.equal(done?.registeredBlock, 7);
  assert.equal(done?.txHash, "0xfeed"); // lowercased on the way in
  assert.equal(getBatch(11155111, small.batchId)?.status, "pending");

  // a registered batch can't be overwritten...
  assert.throws(() => saveBatch({ chainId: 31337, ...base }));
  // ...and an unknown batch can't be marked
  assert.throws(() =>
    markRegistered({
      chainId: 31337,
      batchId: "0x" + "00".repeat(32),
      txHash: "0x1",
      registeredBlock: 1,
      factoryAddress: "0x1",
    }),
  );
});
