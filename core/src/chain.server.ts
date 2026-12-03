import { createPublicClient, http, type PublicClient } from "viem";
import { networks, type NetworkKey } from "./networks.ts";
import { getBatch, getProductName } from "./db.server.ts";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { addresses, abis } from "./contracts.ts";
import { decodeSku } from "./batch.ts";
import { getContractEvents } from "viem/actions";

export function contractAddress(chainId: number) {
  const a = addresses[chainId as keyof typeof addresses];
  if (!a)
    throw new Error(
      `No OilSeal deployment for chain ${chainId}. Deploy, then run export-to-core.`,
    );
  return a.OilSealMerkle; // use the key name your export script writes
}
export function getPublicClient(networkKey: NetworkKey) {
  const net = networks[networkKey];
  const rpcUrl = process.env[net.rpcEnvVar];
  if (!rpcUrl) {
    throw new Error(`Missing env ${net.rpcEnvVar} for ${networkKey}`);
  }
  return createPublicClient({
    chain: net.chain,
    transport: http(rpcUrl),
    pollingInterval: net.pollingIntervalMs,
  });
}

export function getProof(chainId: number, batchId: string, unitId: bigint) {
  const batch = getBatch(chainId, batchId);

  if (!batch) {
    return undefined;
  }

  const loadedTree = StandardMerkleTree.load(JSON.parse(batch?.treeJson));

  for (const [i, v] of loadedTree.entries()) {
    if (BigInt(v[1]) === BigInt(unitId)) {
      return loadedTree.getProof(i);
    }
  }

  return undefined;
}

export async function verifyCode(
  networkKey: NetworkKey,
  batchId: `0x${string}`,
  unitId: bigint,
  secret: `0x${string}`,
) {
  const publicClient = getPublicClient(networkKey);

  const network = networks[networkKey];

  const rawProof = getProof(network.chainId, batchId, unitId);

  if (!rawProof) {
    return { valid: false } as const;
  }

  const proof = rawProof as `0x${string}`[];

  const [valid, claimed, claimedAt_, sku] = await publicClient.readContract({
    address: contractAddress(network.chainId),
    abi: abis.OilSealMerkle,
    functionName: "verify",
    args: [batchId, unitId, secret, proof],
  });

  const decodedSku = decodeSku(sku);
  const productName = getProductName(decodedSku);

  return {
    valid,
    claimed,
    claimedAt: claimedAt_,
    sku: decodedSku,
    product: productName ?? decodedSku,
  };
}

export async function getClaimed(
  networkKey: NetworkKey,
  batchId: `0x${string}`,
  unitId: bigint,
) {
  const publicClient = getPublicClient(networkKey);
  const network = networks[networkKey];
  const batch = getBatch(network.chainId, batchId);

  if (!batch || !batch.registeredBlock) {
    return null;
  }

  const logs = await publicClient.getContractEvents({
    address: contractAddress(network.chainId),
    abi: abis.OilSealMerkle,
    eventName: "Claimed",
    args: { batchId: batchId, unitId: unitId },
    fromBlock: BigInt(batch.registeredBlock),
  });

  return logs[0] ?? null;
}

export async function rpcRoundTrip(client: PublicClient): Promise<number> {
  const t0 = performance.now();
  await client.getBlockNumber({ cacheTime: 0 });
  return performance.now() - t0; // ms, fractional
}

export function isBytes32(x: unknown): x is `0x${string}` {
  return typeof x === "string" && /^0x[0-9a-fA-F]{64}$/.test(x);
}

export function parseUnitId(x: unknown): bigint | null {
  if (typeof x !== "string" || !/^(0|[1-9][0-9]{0,77})$/.test(x)) return null;
  const n = BigInt(x);
  return n < 2n ** 256n ? n : null;
}
