import { type Chain } from "viem";
import { hardhat, optimismSepolia, sepolia } from "viem/chains";

export type NetworkConfig = {
  key: string;
  chainId: number;
  chain: Chain;
  rpcEnvVar: string;
  explorerUrl: string | null;
  pollingIntervalMs: number;
  isL2: boolean;
  hasFinality: boolean;
};

function defineNetworks<
  const T extends { [K in keyof T]: NetworkConfig & { key: K } },
>(n: T): T {
  return n;
}

export const networks = defineNetworks({
  local: {
    key: "local",
    chainId: hardhat.id, // 31337
    chain: hardhat,
    rpcEnvVar: "LOCAL_RPC_URL",
    explorerUrl: null,
    pollingIntervalMs: 100,
    isL2: false,
    hasFinality: false,
  },
  sepolia: {
    key: "sepolia",
    chainId: sepolia.id, // 11155111
    chain: sepolia,
    rpcEnvVar: "SEPOLIA_RPC_URL",
    explorerUrl: "https://sepolia.etherscan.io",
    pollingIntervalMs: 250,
    isL2: false,
    hasFinality: true,
  },
  opSepolia: {
    key: "opSepolia",
    chainId: optimismSepolia.id, // 11155420
    chain: optimismSepolia,
    rpcEnvVar: "OP_SEPOLIA_RPC_URL",
    explorerUrl: "https://sepolia-optimism.etherscan.io",
    pollingIntervalMs: 250,
    isL2: true,
    hasFinality: true,
  },
});

export type NetworkKey = keyof typeof networks;
export type Network = (typeof networks)[NetworkKey];

export const networkKeys = Object.keys(networks) as NetworkKey[];

export function isNetworkKey(value: string): value is NetworkKey {
  return Object.hasOwn(networks, value);
}

export function getNetwork(key: NetworkKey): Network {
  return networks[key];
}

export function getNetworkByChainId(chainId: number): Network | undefined {
  return Object.values(networks).find((n) => n.chainId === chainId);
}
