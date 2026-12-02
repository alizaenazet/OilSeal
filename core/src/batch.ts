import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { bytesToHex, hexToString, keccak256, stringToHex, toBytes } from "viem";
import { toAccount } from "viem/accounts";
import type { UnitData } from "../../contracts/test/helpers/batch";

function newSecret() {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

export function generateSecretHash(secret: `0x${string}`) {
  return keccak256(secret);
}

export function encodeSku(sku: string) {
  if (sku.length === 0) {
    throw new Error("Sku must not be empty");
  }

  if (sku.length > 20) {
    throw new Error("Sku must not be longer than 20 bytes");
  }

  const isASCIIonly = /^[\x00-\x7F]*$/.test(sku);
  if (!isASCIIonly) {
    throw new Error("Sku must be ASCII only");
  }

  return stringToHex(sku, { size: 20 });
}

export function decodeSku(hex: `0x${string}`) {
  return hexToString(hex, { size: 20 });
}

function batchIdFromNumber(batchNo: number) {
  if (!Number.isSafeInteger(batchNo) || batchNo < 0) {
    throw new Error(`Invalid batchNo${batchNo}`);
  }
  return keccak256(toBytes(batchNo, { size: 32 }));
}

type BuildBatchInput = { batchNo: number; count: number; sku: string };
export function buildBatch({ batchNo, count, sku }: BuildBatchInput) {
  const units: UnitData[] = [];
  const valuesOfTree: [`0x${string}`, bigint, `0x${string}`][] = [];
  const skuHex = encodeSku(sku);
  const batchId = batchIdFromNumber(batchNo);

  for (let unitId = 0; unitId < count; unitId++) {
    const secret = newSecret();
    const secretHash = generateSecretHash(secret);

    units.push({
      unitId: BigInt(unitId),
      secret: secret,
      secretHash: secretHash,
    });

    valuesOfTree.push([batchId, BigInt(unitId), secretHash]);
  }

  const tree = StandardMerkleTree.of(valuesOfTree, [
    "bytes32",
    "uint256",
    "bytes32",
  ]);

  return {
    batchId,
    skuHex,
    root: tree.root,
    tree,
    units,
  };
}
