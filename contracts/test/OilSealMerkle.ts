// File partialy code genarate by AI

import { network } from "hardhat";
import { makeBatch } from "../../core/helper/batch.js";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  encodeAbiParameters,
  keccak256,
  pad,
  stringToHex,
  zeroHash,
  type Hex,
} from "viem";

type Batch = ReturnType<typeof makeBatch>;

// Shape of core/test-vectors/leaf.json (made by core/scripts/make-leaf-vector.ts)
interface LeafVector {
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
}

// Read lazily, so a missing vector fails only the vector tests
function loadVector(): LeafVector {
  const file = new URL("../../core/test-vectors/leaf.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8"));
}

describe("OilSealMerkle", async function () {
  const { viem, networkHelpers } = await network.connect();

  const secret = (n: number) => keccak256(stringToHex(`unit-${n}`));
  const deviceHash = keccak256(stringToHex("device-1"));
  const CITY = "Jakarta Selatan";

  const SKU = stringToHex("OIL-10W40-1L", { size: 23 });
  const EMPTY_SKU = pad("0x", { size: 23 });
  const BATCH_ID = keccak256(stringToHex("BATCH-01"));
  const OTHER_BATCH_ID = keccak256(stringToHex("BATCH-02"));
  const ANY_ROOT = keccak256(stringToHex("any-root"));
  const NOT_FOUND = [false, false, 0n, EMPTY_SKU];

  // getProof takes the unit's position in the values passed to makeBatch
  const proofOf = (tree: Batch["tree"], unitIndex: number) =>
    tree.getProof(unitIndex) as Hex[];

  async function deploxFixture() {
    const [admin, factory, relayer, stranger] = await viem.getWalletClients();
    const merkle = await viem.deployContract("OilSealMerkle", [
      admin.account.address,
    ]);

    const FACTORY_ROLE = await merkle.read.FACTORY_ROLE();
    const RELAYER_ROLE = await merkle.read.RELAYER_ROLE();
    await merkle.write.grantRole([FACTORY_ROLE, factory.account.address]);
    await merkle.write.grantRole([RELAYER_ROLE, relayer.account.address]);
    return {
      merkle,
      admin,
      factory,
      relayer,
      stranger,
      FACTORY_ROLE,
      RELAYER_ROLE,
    };
  }

  // BATCH-01 with 3 units, already registered by the factory
  async function registeredBatchFixture() {
    const ctx = await deploxFixture();
    const batch = makeBatch(BATCH_ID, 3);
    await ctx.merkle.write.registerBatch([BATCH_ID, batch.root, 3, SKU], {
      account: ctx.factory.account,
    });
    return { ...ctx, ...batch };
  }

  // Design A, for the shared vector cross check
  async function deployRegistryFixture() {
    const [admin, factory, relayer] = await viem.getWalletClients();
    const registry = await viem.deployContract("OilSealRegistry", [
      admin.account.address,
    ]);
    await registry.write.grantRole([
      await registry.read.FACTORY_ROLE(),
      factory.account.address,
    ]);
    await registry.write.grantRole([
      await registry.read.RELAYER_ROLE(),
      relayer.account.address,
    ]);
    return { registry, factory, relayer };
  }

  describe("claim and verify", () => {
    it("Valid claim emits Claimed with city, and verify returns (true, true, at, sku)", async () => {
      const { merkle, relayer, tree, units } = await networkHelpers.loadFixture(
        registeredBatchFixture,
      );
      const unit = units[0];
      const proof = proofOf(tree, 0);

      // Before the claim: a genuine code, not claimed yet
      assert.deepEqual(
        await merkle.read.verify([BATCH_ID, unit.unitId, unit.secret, proof]),
        [true, false, 0n, SKU],
      );

      // Pin the claim block's timestamp so `at` can be checked exactly
      const at = BigInt(await networkHelpers.time.latest()) + 60n;
      await networkHelpers.time.setNextBlockTimestamp(at);

      await viem.assertions.emitWithArgs(
        merkle.write.claim(
          [BATCH_ID, unit.unitId, unit.secret, proof, CITY, deviceHash],
          { account: relayer.account },
        ),
        merkle,
        "Claimed",
        [BATCH_ID, unit.unitId, CITY, deviceHash, at],
      );

      assert.deepEqual(
        await merkle.read.verify([BATCH_ID, unit.unitId, unit.secret, proof]),
        [true, true, at, SKU],
      );
    });

    it("A second claim of the same unit reverts with AlreadyClaimed", async () => {
      const { merkle, relayer, tree, units } = await networkHelpers.loadFixture(
        registeredBatchFixture,
      );
      const unit = units[1];
      const claim = () =>
        merkle.write.claim(
          [
            BATCH_ID,
            unit.unitId,
            unit.secret,
            proofOf(tree, 1),
            CITY,
            deviceHash,
          ],
          { account: relayer.account },
        );

      await claim();
      await viem.assertions.revertWithCustomError(
        claim(),
        merkle,
        "AlreadyClaimed",
      );
    });

    it("A wrong secret makes verify return false with an empty SKU, and claim reverts with InvalidProof", async () => {
      const { merkle, relayer, tree, units } = await networkHelpers.loadFixture(
        registeredBatchFixture,
      );
      const unitId = units[0].unitId;
      const wrongSecret = secret(99);
      const proof = proofOf(tree, 0);

      assert.deepEqual(
        await merkle.read.verify([BATCH_ID, unitId, wrongSecret, proof]),
        NOT_FOUND,
      );
      await viem.assertions.revertWithCustomError(
        merkle.write.claim(
          [BATCH_ID, unitId, wrongSecret, proof, CITY, deviceHash],
          { account: relayer.account },
        ),
        merkle,
        "InvalidProof",
      );
    });

    it("A proof from another batch is rejected", async () => {
      const { merkle, factory, relayer } = await networkHelpers.loadFixture(
        registeredBatchFixture,
      );
      const other = makeBatch(OTHER_BATCH_ID, 3);
      await merkle.write.registerBatch([OTHER_BATCH_ID, other.root, 3, SKU], {
        account: factory.account,
      });
      const unit = other.units[0];
      const proof = proofOf(other.tree, 0);

      // The code is genuine in its own batch...
      const [validInOwnBatch] = await merkle.read.verify([
        OTHER_BATCH_ID,
        unit.unitId,
        unit.secret,
        proof,
      ]);
      assert.equal(validInOwnBatch, true);

      // ...but not in BATCH-01, because the leaf commits to the batch ID
      assert.deepEqual(
        await merkle.read.verify([BATCH_ID, unit.unitId, unit.secret, proof]),
        NOT_FOUND,
      );
      await viem.assertions.revertWithCustomError(
        merkle.write.claim(
          [BATCH_ID, unit.unitId, unit.secret, proof, CITY, deviceHash],
          { account: relayer.account },
        ),
        merkle,
        "InvalidProof",
      );
    });

    it("unitId >= count is rejected, even with a proof that matches the root", async () => {
      const { merkle, factory, relayer } =
        await networkHelpers.loadFixture(deploxFixture);

      // Build 4 leaves but register a count of 3: unit 3 has a valid proof
      // for the root, so only the count check can stop it
      const { root, tree, units } = makeBatch(BATCH_ID, 4);
      await merkle.write.registerBatch([BATCH_ID, root, 3, SKU], {
        account: factory.account,
      });
      const unit = units[3];
      const proof = proofOf(tree, 3);

      assert.deepEqual(
        await merkle.read.verify([BATCH_ID, unit.unitId, unit.secret, proof]),
        NOT_FOUND,
      );
      await viem.assertions.revertWithCustomError(
        merkle.write.claim(
          [BATCH_ID, unit.unitId, unit.secret, proof, CITY, deviceHash],
          { account: relayer.account },
        ),
        merkle,
        "InvalidProof",
      );
    });
  });

  describe("registerBatch", () => {
    it("registerBatch emits BatchRegistered with the SKU", async () => {
      const { merkle, factory } =
        await networkHelpers.loadFixture(deploxFixture);
      const { root } = makeBatch(BATCH_ID, 3);

      await viem.assertions.emitWithArgs(
        merkle.write.registerBatch([BATCH_ID, root, 3, SKU], {
          account: factory.account,
        }),
        merkle,
        "BatchRegistered",
        [BATCH_ID, root, 3, SKU, factory.account.address],
      );
    });

    it("Registering the same batch twice reverts with BatchExists", async () => {
      const { merkle, factory, root } = await networkHelpers.loadFixture(
        registeredBatchFixture,
      );
      const again = makeBatch(BATCH_ID, 5);

      await viem.assertions.revertWithCustomError(
        merkle.write.registerBatch([BATCH_ID, again.root, 5, SKU], {
          account: factory.account,
        }),
        merkle,
        "BatchExists",
      );

      // The first registration is untouched
      const [storedRoot, storedCount] = await merkle.read.batches([BATCH_ID]);
      assert.equal(storedRoot, root);
      assert.equal(storedCount, 3);
    });

    it("registerBatch with a zero root reverts with EmptyRoot", async () => {
      const { merkle, factory } =
        await networkHelpers.loadFixture(deploxFixture);

      await viem.assertions.revertWithCustomError(
        merkle.write.registerBatch([BATCH_ID, zeroHash, 3, SKU], {
          account: factory.account,
        }),
        merkle,
        "EmptyRoot",
      );
    });

    it("registerBatch with a zero count reverts with EmptyCount", async () => {
      const { merkle, factory } =
        await networkHelpers.loadFixture(deploxFixture);

      await viem.assertions.revertWithCustomError(
        merkle.write.registerBatch([BATCH_ID, ANY_ROOT, 0, SKU], {
          account: factory.account,
        }),
        merkle,
        "EmptyCount",
      );
    });

    it("registerBatch with an empty SKU reverts with EmptySku", async () => {
      const { merkle, factory } =
        await networkHelpers.loadFixture(deploxFixture);

      await viem.assertions.revertWithCustomError(
        merkle.write.registerBatch([BATCH_ID, ANY_ROOT, 3, EMPTY_SKU], {
          account: factory.account,
        }),
        merkle,
        "EmptySku",
      );
    });
  });

  describe("access control", () => {
    it("A caller without the right role reverts with AccessControlUnauthorizedAccount", async () => {
      const {
        merkle,
        factory,
        stranger,
        tree,
        units,
        FACTORY_ROLE,
        RELAYER_ROLE,
      } = await networkHelpers.loadFixture(registeredBatchFixture);

      // registerBatch needs FACTORY_ROLE
      await viem.assertions.revertWithCustomErrorWithArgs(
        merkle.write.registerBatch([OTHER_BATCH_ID, ANY_ROOT, 3, SKU], {
          account: stranger.account,
        }),
        merkle,
        "AccessControlUnauthorizedAccount",
        [stranger.account.address, FACTORY_ROLE],
      );

      // claim needs RELAYER_ROLE: holding FACTORY_ROLE is not enough
      await viem.assertions.revertWithCustomErrorWithArgs(
        merkle.write.claim(
          [
            BATCH_ID,
            units[0].unitId,
            units[0].secret,
            proofOf(tree, 0),
            CITY,
            deviceHash,
          ],
          { account: factory.account },
        ),
        merkle,
        "AccessControlUnauthorizedAccount",
        [factory.account.address, RELAYER_ROLE],
      );
    });
  });

  describe("shared test vector (core/test-vectors/leaf.json)", () => {
    it("The vector is self-consistent: secretHash and leaf follow the contract's formulas", () => {
      const v = loadVector();

      assert.equal(keccak256(v.secret), v.secretHash);
      // leaf = keccak256(bytes.concat(keccak256(abi.encode(batchId, unitId, secretHash))))
      const leaf = keccak256(
        keccak256(
          encodeAbiParameters(
            [{ type: "bytes32" }, { type: "uint256" }, { type: "bytes32" }],
            [v.batchId, BigInt(v.unitId), v.secretHash],
          ),
        ),
      );
      assert.equal(leaf, v.leaf);
      assert.equal(v.skuHex, stringToHex(v.sku, { size: 23 }));
    });

    it("Design B: verify accepts the vector's proof and returns its SKU", async () => {
      const v = loadVector();
      const { merkle, factory } =
        await networkHelpers.loadFixture(deploxFixture);

      await merkle.write.registerBatch([v.batchId, v.root, v.count, v.skuHex], {
        account: factory.account,
      });

      assert.deepEqual(
        await merkle.read.verify([
          v.batchId,
          BigInt(v.unitId),
          v.secret,
          v.proof,
        ]),
        [true, false, 0n, v.skuHex],
      );
    });

    it("Design A: the vector's secretHash registers through registerUnits and its secret claims", async () => {
      const v = loadVector();
      const { registry, factory, relayer } = await networkHelpers.loadFixture(
        deployRegistryFixture,
      );

      await registry.write.registerUnits([[v.secretHash], v.skuHex], {
        account: factory.account,
      });

      const at = BigInt(await networkHelpers.time.latest()) + 60n;
      await networkHelpers.time.setNextBlockTimestamp(at);

      // Design A indexes Claimed by unitHash, which must be the vector's secretHash
      await viem.assertions.emitWithArgs(
        registry.write.claim([v.secret, CITY, deviceHash], {
          account: relayer.account,
        }),
        registry,
        "Claimed",
        [v.secretHash, CITY, deviceHash, at],
      );

      assert.deepEqual(await registry.read.verify([v.secret]), [
        true,
        true,
        at,
        v.skuHex,
      ]);
    });
  });
});
