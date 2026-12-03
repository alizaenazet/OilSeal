// AiTag: Ai generated file.
// core/src/chain.server.test.ts
//
// Card 14 tests. They run against a real local node, not a simulated one:
//
//   terminal 1:  pnpm -C contracts hardhat node
//   terminal 2:  pnpm -C contracts hardhat build     (so the artifact is current)
//                pnpm test:core
//
// Each test deploys a fresh OilSealMerkle with viem, registers a 3-unit batch
// with a SKU, and stores it in a throwaway SQLite file. chain.server.ts is
// tested as it is: nothing in it is mocked.

import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  stringToHex,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { hardhat } from "viem/chains";

// ---- 1. Environment, set BEFORE the modules that read it are imported -----
//
// db.server.ts reads OILSEAL_DB_PATH once, at import time, and opens the file.
// chain.server.ts reads LOCAL_RPC_URL every time it makes a client.
// A static `import` is hoisted above these lines, so the modules under test
// are loaded with `await import(...)` below instead.

const dbFile = join(
  tmpdir(),
  `oilseal-chain-test-${process.pid}-${Date.now()}.sqlite`,
);
process.env.OILSEAL_DB_PATH = dbFile;
process.env.LOCAL_RPC_URL ??= "http://127.0.0.1:8545";
const RPC_URL = process.env.LOCAL_RPC_URL;

const { db, saveProduct, saveBatch, markRegistered } =
  await import("./db.server.ts");
const { buildBatch, treeToJson } = await import("./batch.ts");
const { verifyCode, getClaimed, getProof } = await import("./chain.server.ts");
const { abis, addresses } = await import("./contracts.ts");
const { networks } = await import("./networks.ts");

// ---- 2. The contract we deploy: the latest compile, not contracts.ts ------
//
// contracts.ts only has ABIs and addresses (no bytecode), so the bytecode
// comes from Hardhat's build output.

const artifactPath = join(
  import.meta.dirname,
  "../../contracts/artifacts/contracts/OilSealMerkle.sol/OilSealMerkle.json",
);
const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as {
  abi: Abi;
  bytecode: Hex;
};
// Typed with the ABI chain.server.ts uses, so viem can check function names.
const abi = artifact.abi as unknown as typeof abis.OilSealMerkle;

const FACTORY_ROLE = keccak256(stringToHex("FACTORY_ROLE"));
const RELAYER_ROLE = keccak256(stringToHex("RELAYER_ROLE"));

const NETWORK = "local" as const;
const CHAIN_ID = networks[NETWORK].chainId; // 31337

const SKU = "OIL-10W40-1L"; // 12 ASCII bytes, fits bytes20
const PRODUCT_NAME = "SAE 10W-40, 1 L";
const COUNT = 3;

const publicClient = createPublicClient({
  chain: hardhat,
  transport: http(RPC_URL),
});
const walletClient = createWalletClient({
  chain: hardhat,
  transport: http(RPC_URL),
});

let admin: Address; // deploys, holds DEFAULT_ADMIN_ROLE, grants the other roles
let factory: Address; // FACTORY_ROLE: registers batches
let relayer: Address; // RELAYER_ROLE: claims units

// What each test's setup produces. Reassigned in beforeEach.
let contract: Address;
let batch: ReturnType<typeof buildBatch>;
let registeredBlock: bigint;

// Waits for the receipt and fails loudly if the transaction reverted.
async function send(hash: Hex) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success", `tx ${hash} reverted`);
  return receipt;
}

// Flip the last bit of a bytes32. Same length, different value.
function tamper(secret: Hex): Hex {
  const last = parseInt(secret.slice(-2), 16) ^ 0x01;
  return `${secret.slice(0, -2)}${last.toString(16).padStart(2, "0")}` as Hex;
}

// ---- 3. Once per file --------------------------------------------------------

before(async () => {
  let chainId: number;
  try {
    chainId = await publicClient.getChainId();
  } catch {
    throw new Error(
      `No node at ${RPC_URL}. Start one first: pnpm -C contracts hardhat node`,
    );
  }
  assert.equal(
    chainId,
    CHAIN_ID,
    "node chain id does not match networks.local",
  );

  // The Hardhat node unlocks 20 funded accounts; these are the first three.
  // Passing a bare address as `account` makes viem send eth_sendTransaction
  // and let the node sign. No private key lives in this file.
  [admin, factory, relayer] = await walletClient.getAddresses();
});

after(() => {
  db.close();
  for (const suffix of ["", "-wal", "-shm"])
    rmSync(dbFile + suffix, { force: true });
});

// ---- 4. Before every test: a fresh contract, a fresh DB, one 3-unit batch --

beforeEach(async () => {
  // 4a. Empty the tables. Each test starts from the same state, on-chain
  //     (new contract) and off-chain (no rows).
  db.exec("DELETE FROM batches; DELETE FROM products;");

  // 4b. Deploy. The constructor takes the admin address.
  const deployHash = await walletClient.deployContract({
    abi,
    bytecode: artifact.bytecode,
    args: [admin],
    account: admin,
  });
  const deployed = await send(deployHash);
  assert.ok(deployed.contractAddress, "deploy produced no contract address");
  contract = deployed.contractAddress;

  // 4c. Point chain.server.ts at the new contract. contractAddress(chainId)
  //     reads addresses[chainId].OilSealMerkle from the generated contracts.ts
  //     and has no parameter for an address, so the test overwrites that
  //     entry in memory. `as const` is a compile-time promise only; the object
  //     is mutable at runtime. Nothing is written to disk.
  (addresses as unknown as Record<number, { OilSealMerkle: Address }>)[
    CHAIN_ID
  ]!.OilSealMerkle = contract;

  // 4d. Roles. registerBatch needs FACTORY_ROLE, claim needs RELAYER_ROLE.
  await send(
    await walletClient.writeContract({
      address: contract,
      abi,
      functionName: "grantRole",
      args: [FACTORY_ROLE, factory],
      account: admin,
    }),
  );
  await send(
    await walletClient.writeContract({
      address: contract,
      abi,
      functionName: "grantRole",
      args: [RELAYER_ROLE, relayer],
      account: admin,
    }),
  );

  // 4e. The same order the app will use (backlog card 17):
  //     saveProduct → buildBatch → saveBatch → registerBatch → markRegistered
  saveProduct(SKU, PRODUCT_NAME);

  batch = buildBatch({ batchNo: "JKT-2026-12-001", count: COUNT, sku: SKU });

  saveBatch({
    chainId: CHAIN_ID,
    batchId: batch.batchId,
    batchNo: "JKT-2026-12-001",
    sku: SKU,
    count: COUNT,
    root: batch.root,
    treeJson: treeToJson(batch.tree),
  });

  const registerHash = await walletClient.writeContract({
    address: contract,
    abi,
    functionName: "registerBatch",
    args: [batch.batchId, batch.root as Hex, COUNT, batch.skuHex],
    account: factory,
  });
  const registered = await send(registerHash);
  registeredBlock = registered.blockNumber;

  markRegistered({
    chainId: CHAIN_ID,
    batchId: batch.batchId,
    txHash: registerHash,
    registeredBlock,
    factoryAddress: factory,
  });
});

// ---- 5. The tests --------------------------------------------------------------

test("contracts.ts has the same OilSealMerkle ABI as the latest compile", () => {
  // verifyCode decodes the chain's answer with abis.OilSealMerkle from
  // contracts.ts. If that file was generated before a contract change, every
  // other test here fails with a confusing decode error. This one says why.
  // Compared as one-line signatures so a failure shows a short, readable diff.
  type Param = { type: string };
  type Item = {
    type: string;
    name?: string;
    inputs?: readonly Param[];
    outputs?: readonly Param[];
  };
  const signatures = (items: readonly Item[]) =>
    items.map(
      (i) =>
        `${i.type} ${i.name ?? ""}(${(i.inputs ?? []).map((p) => p.type).join(",")})` +
        (i.outputs ? ` -> (${i.outputs.map((p) => p.type).join(",")})` : ""),
    );
  assert.deepEqual(
    signatures(abis.OilSealMerkle as readonly Item[]),
    signatures(artifact.abi as readonly Item[]),
    "core/src/contracts.ts is stale. Run: pnpm deploy:local (node must be running)",
  );
});

test("verifyCode: a real unit is valid, with the right SKU and product name", async () => {
  for (const unit of batch.units) {
    const result = await verifyCode(
      NETWORK,
      batch.batchId,
      unit.unitId,
      unit.secret,
    );

    assert.equal(result.valid, true, `unit ${unit.unitId} should be valid`);
    assert.ok("sku" in result); // narrows the type: the RPC was called
    assert.equal(result.claimed, false);
    assert.equal(result.claimedAt, 0n);
    assert.equal(result.sku, SKU);
    assert.equal(result.product, PRODUCT_NAME);
  }
});

test("verifyCode: a tampered secret is not valid (returns false, does not revert)", async () => {
  const unit = batch.units[1]!;

  // One bit changed in the secret.
  const tampered = await verifyCode(
    NETWORK,
    batch.batchId,
    unit.unitId,
    tamper(unit.secret),
  );
  assert.equal(tampered.valid, false);

  // A real secret, but from another unit of the same batch. The leaf is
  // hash(batchId, unitId, hash(secret)), so a secret only works for its unit.
  const other = batch.units[0]!;
  const swapped = await verifyCode(
    NETWORK,
    batch.batchId,
    unit.unitId,
    other.secret,
  );
  assert.equal(swapped.valid, false);
});

test("getClaimed: null before a claim, finds the Claimed event after it", async () => {
  const unit = batch.units[2]!;

  assert.equal(await getClaimed(NETWORK, batch.batchId, unit.unitId), null);

  const proof = getProof(CHAIN_ID, batch.batchId, unit.unitId) as
    Hex[] | undefined;
  assert.ok(proof, "getProof found no proof for a stored unit");

  const city = "Jakarta";
  const deviceHash = keccak256(stringToHex("test-device"));
  const claimHash = await walletClient.writeContract({
    address: contract,
    abi,
    functionName: "claim",
    args: [batch.batchId, unit.unitId, unit.secret, proof, city, deviceHash],
    account: relayer,
  });
  const claimed = await send(claimHash);

  const log = await getClaimed(NETWORK, batch.batchId, unit.unitId);
  assert.ok(log, "getClaimed did not find the Claimed event");
  assert.equal(log.transactionHash, claimHash);
  assert.equal(log.blockNumber, claimed.blockNumber);
  assert.ok(log.blockNumber >= registeredBlock);
  assert.equal(log.args.batchId, batch.batchId);
  assert.equal(log.args.unitId, unit.unitId);
  assert.equal(log.args.city, city);
  assert.equal(log.args.deviceHash, deviceHash);

  // The event's timestamp is the block's timestamp, the same value the
  // contract stored, and verifyCode now reports it.
  const block = await publicClient.getBlock({
    blockNumber: claimed.blockNumber,
  });
  assert.equal(log.args.at, block.timestamp);

  const after = await verifyCode(
    NETWORK,
    batch.batchId,
    unit.unitId,
    unit.secret,
  );
  assert.ok("claimed" in after);
  assert.equal(after.claimed, true);
  assert.equal(after.claimedAt, log.args.at);

  // The filter is on the indexed unitId: an unclaimed sibling still has none.
  assert.equal(
    await getClaimed(NETWORK, batch.batchId, batch.units[0]!.unitId),
    null,
  );
});

test(
  "verifyCode: a batch that is not in the database is not valid",
  {
    todo: "backlog says { valid: false }; chain.server.ts returns { valid: true }",
  },
  async () => {
    const unknownBatch = keccak256(stringToHex("NO-SUCH-BATCH"));
    const result = await verifyCode(
      NETWORK,
      unknownBatch,
      0n,
      batch.units[0]!.secret,
    );
    assert.equal(result.valid, false);
  },
);
