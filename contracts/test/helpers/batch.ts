import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { keccak256, pad, toHex } from "viem";
import { randomBytes } from "node:crypto";

export interface UnitData {
  unitId: bigint;
  secret: `0x${string}`;
  secretHash: `0x${string}`;
}

export function makeBatch(batchId: `0x${string}`, unitCounts: number) {
  const units: UnitData[] = [];
  const valuesOfTree: [`0x${string}`, bigint, `0x${string}`][] = [];

  for (let unitId = 0; unitId < unitCounts; unitId++) {
    const secret = pad(toHex(randomBytes(16), { size: 32 }));
    const secretHash = keccak256(secret);
    units.push({ unitId: BigInt(unitId), secret, secretHash });
    valuesOfTree.push([batchId, BigInt(unitId), secretHash]);
  }

  const tree = StandardMerkleTree.of(valuesOfTree, [
    "bytes32",
    "uint256",
    "bytes32",
  ]);

  return { root: tree.root as `0x${string}`, tree, units };
}

export type BatchTree = StandardMerkleTree<
  [`0x${string}`, bigint, `0x${string}`]
>;

export function treeToJson(tree: BatchTree): string {
  return JSON.stringify(tree.dump(), (_key, value) =>
    typeof value == "bigint" ? value.toString() : value,
  );
}

export function scanUrl(
  baseUrl: string,
  chainId: number,
  batchId: `0x${string}`,
  unitId: number | bigint,
  secret: `0x${string}`,
): string {
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/v`);
  url.searchParams.set("c", String(chainId));
  url.searchParams.set("b", batchId);
  url.searchParams.set("u", String(unitId));
  url.searchParams.set("s", secret);
  return url.toString();
}
