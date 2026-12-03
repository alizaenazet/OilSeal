// Mostly Ai generated file.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { concat, encodePacked, keccak256, type Hex } from "viem";
import {
  buildBatch,
  decodeSku,
  encodeSku,
  generateSecretHash,
} from "./batch.ts";

// ---------------------------------------------------------------------------
// The shared vector. Written once by core/scripts/make-leaf-vector.ts and also
// checked by contracts/test/OilSealMerkle.ts, so a pass here + a pass there
// means TypeScript and Solidity agree on the exact same bytes.
// ---------------------------------------------------------------------------
type LeafVector = {
  batchId: Hex;
  unitId: number;
  secret: Hex;
  secretHash: Hex;
  leaf: Hex;
  root: Hex;
  proof: Hex[];
  count: number;
  sku: string;
  skuHex: Hex;
};

const vector: LeafVector = JSON.parse(
  readFileSync(new URL("../test-vectors/leaf.json", import.meta.url), "utf8"),
);

const LEAF_TYPES = ["bytes32", "uint256", "bytes32"] as const;

// The leaf exactly as OilSealMerkle computes it on-chain:
//   keccak256(bytes.concat(keccak256(abi.encodePacked(batchId, unitId, secretHash))))
// Written out by hand on purpose: it must NOT call the OZ library, otherwise we
// would be checking the library against itself.
function contractLeaf(batchId: Hex, unitId: bigint, secretHash: Hex): Hex {
  const packed = encodePacked([...LEAF_TYPES], [batchId, unitId, secretHash]);
  return keccak256(keccak256(packed));
}

// What MerkleProof.processProof does in Solidity: walk up from the leaf,
// hashing with each sibling, smaller value first (sorted pairs).
function foldProof(leaf: Hex, proof: Hex[]): Hex {
  return proof.reduce<Hex>((node, sibling) => {
    const [a, b] =
      BigInt(node) < BigInt(sibling) ? [node, sibling] : [sibling, node];
    return keccak256(concat([a, b]));
  }, leaf);
}

describe("leaf.json vector", () => {
  const unitId = BigInt(vector.unitId);

  it("secretHash = keccak256(secret)", () => {
    assert.equal(generateSecretHash(vector.secret), vector.secretHash);
  });

  it("leaf rebuilt from (batchId, unitId, secretHash) matches", () => {
    const value = [vector.batchId, unitId, vector.secretHash];
    const leaf = contractLeaf(vector.batchId, unitId, vector.secretHash);

    assert.equal(leaf, vector.leaf, "contract-style leaf differs from vector");

    // Same leaf via OZ's own encoding (abi.encode). Equal only because all
    // three types are 32 bytes wide, so encode and encodePacked give the same bytes.
    const ozTree = StandardMerkleTree.of([value], [...LEAF_TYPES]);
    assert.equal(
      ozTree.leafHash(value),
      vector.leaf,
      "OZ leafHash differs from vector",
    );
  });

  it("proof folds the leaf up to the root", () => {
    assert.equal(foldProof(vector.leaf, vector.proof), vector.root);
    assert.ok(
      StandardMerkleTree.verify(
        vector.root,
        [...LEAF_TYPES],
        [vector.batchId, unitId, vector.secretHash],
        vector.proof,
      ),
    );
  });

  it("a wrong secret does not reach the root", () => {
    const badSecret = ("0x" + "11".repeat(32)) as Hex;
    const badLeaf = contractLeaf(
      vector.batchId,
      unitId,
      generateSecretHash(badSecret),
    );
    assert.notEqual(foldProof(badLeaf, vector.proof), vector.root);
  });

  it("skuHex matches the vector, and decodes back", () => {
    assert.equal(encodeSku(vector.sku), vector.skuHex);
    assert.equal(decodeSku(vector.skuHex), vector.sku);
  });
});

describe("buildBatch uses the same leaf encoding as the contract", () => {
  const batch = buildBatch({
    batchNo: "JKT-2026-12-002",
    count: 5,
    sku: vector.sku,
  });

  it("returns the encoded SKU", () => {
    assert.equal(batch.skuHex, vector.skuHex);
  });

  it("every unit: secretHash, contract leaf and proof all line up with root", () => {
    assert.equal(batch.units.length, 5);

    for (const [i, unit] of batch.tree.entries()) {
      const [batchId, unitId, secretHash] = unit;
      const u = batch.units[Number(unitId)];

      assert.equal(batchId, batch.batchId);
      assert.equal(generateSecretHash(u.secret), secretHash);

      const leaf = contractLeaf(batchId, unitId, secretHash);
      assert.equal(
        batch.tree.leafHash(unit),
        leaf,
        `unit ${unitId}: tree leaf ≠ contract leaf`,
      );
      assert.equal(
        foldProof(leaf, batch.tree.getProof(i) as Hex[]),
        batch.root,
        `unit ${unitId}: proof fails`,
      );
    }
  });

  it("never reuses a secret", () => {
    const secrets = new Set(batch.units.map((u) => u.secret));
    assert.equal(secrets.size, batch.units.length);
  });
});

describe("encodeSku limits (bytes20 on-chain)", () => {
  it("accepts exactly 20 characters", () => {
    const sku = "A".repeat(20);
    const hex = encodeSku(sku);
    assert.equal(hex.length, 2 + 40); // "0x" + 20 bytes
    assert.equal(decodeSku(hex), sku);
  });

  it("rejects 21 characters", () => {
    assert.throws(() => encodeSku("A".repeat(21)), /longer than 20/);
  });

  it("rejects an empty SKU", () => {
    assert.throws(() => encodeSku(""), /empty/);
  });

  it("rejects non-ASCII", () => {
    assert.throws(() => encodeSku("ÖL-10W40-1L"), /ASCII/); // 2 bytes for Ö
    assert.throws(() => encodeSku("OIL-🛢️"), /ASCII/);
  });
});
