// This file fully AI generated.
//
// core/scripts/export-to-core.ts
//
// Reads every Ignition deployment (ignition/deployments/chain-<id>/) and writes
// core/src/contracts.ts with:
//   - abis:      one ABI per contract, `as const` so viem can type every call
//   - addresses: addresses[chainId][ContractName]
//
// The ABI comes from each deployment's frozen artifact (what is actually on
// that chain), not from contracts/artifacts (your latest compile). If two
// chains have different ABIs for the same contract, the script stops: that
// means one chain runs an older version and needs a redeploy.
//
// Run from anywhere: all paths are built from this file's location.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// ---- Settings -------------------------------------------------------------

/** First argument of buildModule("OilSeal", ...) in ignition/modules/OilSeal.ts. */
const MODULE_ID = "OilSeal";

/** Contracts the app is allowed to know about. Anything else is an error. */
const CONTRACT_NAMES = ["OilSealMerkle", "OilSealRegistry"] as const;
type ContractName = (typeof CONTRACT_NAMES)[number];

const coreDir = path.resolve(import.meta.dirname, "..");
const contractsDir = path.resolve(coreDir, "..", "contracts");
const deploymentsDir = path.join(contractsDir, "ignition", "deployments");
const outFile = path.join(coreDir, "src", "contracts.ts");

// ---- Types for the two JSON files we read ---------------------------------

/** deployed_addresses.json: { "OilSeal#OilSealMerkle": "0x5FbDB..." } */
type DeployedAddresses = Record<string, string>;

/** The only part of an Ignition artifact we need. */
type Artifact = { contractName: string; abi: unknown[] };

// ---- Helpers ---------------------------------------------------------------

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

function isContractName(name: string): name is ContractName {
  return (CONTRACT_NAMES as readonly string[]).includes(name);
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** "chain-31337" -> 31337, anything else -> null. */
function parseChainDir(dirName: string): number | null {
  const match = /^chain-(\d+)$/.exec(dirName);
  return match ? Number(match[1]) : null;
}

// ---- Main ------------------------------------------------------------------

async function main() {
  if (!existsSync(deploymentsDir)) {
    throw new Error(
      `No deployments folder at ${deploymentsDir}.\n` +
        `Deploy first: pnpm -C contracts hardhat ignition deploy ignition/modules/OilSeal.ts --network localhost`,
    );
  }

  const chainDirs = (await readdir(deploymentsDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, chainId: parseChainDir(entry.name) }))
    .filter((d): d is { name: string; chainId: number } => d.chainId !== null)
    .sort((a, b) => a.chainId - b.chainId);

  if (chainDirs.length === 0) {
    throw new Error(
      `No chain-<id> folders in ${deploymentsDir}. Nothing to export.`,
    );
  }

  const abis: Partial<Record<ContractName, unknown[]>> = {};
  /** Which chain each ABI came from, to name both chains in a mismatch error. */
  const abiSource: Partial<Record<ContractName, number>> = {};
  const addresses: Record<number, Partial<Record<ContractName, string>>> = {};

  for (const { name: dirName, chainId } of chainDirs) {
    const chainDir = path.join(deploymentsDir, dirName);
    const addressesFile = path.join(chainDir, "deployed_addresses.json");

    if (!existsSync(addressesFile)) {
      // Ignition creates the folder before the first transaction is confirmed.
      // A folder without this file is a deploy that never finished.
      console.warn(
        `skip ${dirName}: no deployed_addresses.json (unfinished deploy?)`,
      );
      continue;
    }

    const deployed = await readJson<DeployedAddresses>(addressesFile);
    addresses[chainId] = {};

    // Keys look like "OilSeal#OilSealMerkle": "<module id>#<contract name>".
    for (const [futureId, address] of Object.entries(deployed).sort()) {
      const [moduleId, contractName] = futureId.split("#");

      if (
        moduleId !== MODULE_ID ||
        contractName === undefined ||
        !isContractName(contractName)
      ) {
        throw new Error(
          `${dirName}: unexpected future ID "${futureId}". ` +
            `Expected "${MODULE_ID}#<one of ${CONTRACT_NAMES.join(", ")}>". ` +
            `If you renamed the module or a contract, update this script.`,
        );
      }
      if (!ADDRESS_RE.test(address)) {
        throw new Error(
          `${dirName}: "${address}" for ${contractName} is not a 20-byte hex address.`,
        );
      }

      // The artifact Ignition froze when it deployed this contract to this chain.
      const artifactFile = path.join(chainDir, "artifacts", `${futureId}.json`);
      const artifact = await readJson<Artifact>(artifactFile);

      const previous = abis[contractName];
      if (previous === undefined) {
        abis[contractName] = artifact.abi;
        abiSource[contractName] = chainId;
      } else if (JSON.stringify(previous) !== JSON.stringify(artifact.abi)) {
        throw new Error(
          `${contractName} has a different ABI on chain ${chainId} than on chain ${abiSource[contractName]}.\n` +
            `One of them runs an older version. Redeploy it so every chain runs the same code.`,
        );
      }

      addresses[chainId][contractName] = address;
    }
  }

  const missing = CONTRACT_NAMES.filter((name) => abis[name] === undefined);
  if (missing.length > 0) {
    throw new Error(`Not deployed on any chain: ${missing.join(", ")}.`);
  }

  // ---- Write core/src/contracts.ts -----------------------------------------

  // JSON is valid TypeScript object syntax, so JSON.stringify writes the literal
  // for us. `as const` then keeps every string as its exact literal type.
  const abiEntries = CONTRACT_NAMES.map(
    (name) =>
      `  ${name}: ${JSON.stringify(abis[name], null, 2).replaceAll("\n", "\n  ")},`,
  ).join("\n");

  // Written by hand (not JSON.stringify) so chain IDs are number keys:
  // keyof typeof addresses is then 31337, not the string "31337".
  const addressEntries = Object.entries(addresses)
    .map(([chainId, byName]) => {
      const lines = Object.entries(byName).map(
        ([name, addr]) => `    ${name}: "${addr}",`,
      );
      return `  ${chainId}: {\n${lines.join("\n")}\n  },`;
    })
    .join("\n");

  const content = `// Generated by core/scripts/export-to-core.ts. Do not edit by hand.
// Regenerate with: pnpm deploy:local (or run the export script directly).

export const abis = {
${abiEntries}
} as const;

export const addresses = {
${addressEntries}
} as const;

export type ContractName = keyof typeof abis;
export type DeployedChainId = keyof typeof addresses;
`;

  // Only write when something changed, so the file's timestamp and git status
  // stay quiet when you re-run the export without a new deploy.
  const current = existsSync(outFile) ? await readFile(outFile, "utf8") : null;
  if (current === content) {
    console.log(`unchanged ${path.relative(process.cwd(), outFile)}`);
    return;
  }

  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, content);

  const summary = Object.entries(addresses)
    .map(([id, byName]) => `  chain ${id}: ${Object.keys(byName).join(", ")}`)
    .join("\n");
  console.log(`wrote ${path.relative(process.cwd(), outFile)}\n${summary}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
