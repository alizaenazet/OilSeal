# OilSeal contracts (Hardhat 3 + viem)

Two designs of the same registry, deployed together by one Ignition module:

| Contract          | Design                                   | Used by                 |
| ----------------- | ---------------------------------------- | ----------------------- |
| `OilSealMerkle`   | B: one Merkle root per batch             | the whole system        |
| `OilSealRegistry` | A: one storage slot per bottle           | the benchmark only      |

Run every command below from this `contracts/` folder, after `pnpm install` at the repo root.

## Test

```shell
pnpm hardhat test                 # all tests
pnpm hardhat test --gas-stats     # plus the gas table
```

## Deploy

The module is [`ignition/modules/OilSeal.ts`](ignition/modules/OilSeal.ts). It deploys both contracts with the network's first account as `admin`, which gets `DEFAULT_ADMIN_ROLE` on both. It grants no other roles: the admin actor does that (backlog card 16).

### 1. Dry run on the in-process chain

```shell
pnpm hardhat ignition deploy ignition/modules/OilSeal.ts
```

This deploys to a throwaway chain inside the command and prints two addresses. Nothing is saved.

### 2. Local Hardhat node (chain 31337)

Terminal 1. Keep it running; the RPC is `http://127.0.0.1:8545`, and accounts #0 to #19 and their keys are printed. These keys are public: use them only on this chain.

```shell
pnpm hardhat node
```

Terminal 2:

```shell
pnpm hardhat ignition deploy ignition/modules/OilSeal.ts --network localhost
```

Expected addresses on a fresh node:

```
OilSeal#OilSealMerkle   - 0x5FbDB2315678afecb367f032d93F642f64180aa3
OilSeal#OilSealRegistry - 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
```

They are saved in `ignition/deployments/chain-31337/deployed_addresses.json` (gitignored). Running the same command again prints `Nothing new to deploy`.

**After restarting the node**, the chain is empty again. Redeploy with `--reset`:

```shell
pnpm hardhat ignition deploy ignition/modules/OilSeal.ts --network localhost --reset
```

You get the same two addresses: a contract address depends only on the deployer and its nonce, and both start over on a fresh chain. (On chain 31337, Ignition also notices a restarted node by itself and wipes the old record, but `--reset` makes it explicit.)

### 3. Sepolia (chain 11155111)

Store the two secrets once in the encrypted Hardhat keystore. Never use a Hardhat test key here.

```shell
pnpm hardhat keystore set SEPOLIA_RPC_URL
pnpm hardhat keystore set SEPOLIA_PRIVATE_KEY
```

Check that the deployer has Sepolia ETH, then deploy. Ignition asks `Confirm deploy to network sepolia (11155111)?`; answer `y`.

```shell
pnpm hardhat ignition deploy ignition/modules/OilSeal.ts --network sepolia
```

Commit `ignition/deployments/chain-11155111/`: it is the record of the public deployment.

If the run stops halfway (RPC error, low balance), run the same command again without `--reset`: Ignition resumes from its journal and doesn't deploy twice.

OP Sepolia and `--verify` need the `opSepolia` network and the Etherscan API key in `hardhat.config.ts` first (backlog card 31).

## Notes

- **Build profile.** `ignition deploy` compiles with the `production` profile (optimizer on, 200 runs), while `hardhat test` uses `default` (optimizer off). Deployed bytecode and gas therefore differ from the test run. When you compare receipt gas with `--gas-stats`, run the tests with `--build-profile production`.
- **Non-local chains** (Kurtosis, Sepolia, OP Sepolia) always ask before deploying, and again before a `--reset`. Set `HARDHAT_IGNITION_CONFIRM_DEPLOYMENT=1` or `HARDHAT_IGNITION_CONFIRM_RESET=1` to skip the prompts in scripts.
- **Kurtosis** (chain 3151908) is not 31337, so Ignition won't notice a new enclave. Every new enclave is a new chain: deploy with `--reset`.
