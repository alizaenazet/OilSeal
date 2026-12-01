> This file fully AI generated.

# @oilseal/core

The whole app's logic with no user interface. The bench scripts use it now (Phase 1), and the Next.js app wraps it in Phase 2. The code we measure is the code that ships.

## Browser-safety rule

Files named `*.server.ts` use Node only things: SQLite and private keys. They must never be imported by code that runs in the browser.

- Browser code may import only the browser safe files listed below.
- Do not add `import "server-only"` inside `core/`. It throws in plain Node scripts, which would break the bench.
- The app adds that guard in its own server wrappers in Phase 2 (`app/src/server/core.ts`).

## Files

| Import                         | File                    | Browser-safe | What it does                                              |
| ------------------------------ | ----------------------- | ------------ | --------------------------------------------------------- |
| `@oilseal/core/batch`          | `src/batch.ts`          | Yes          | Secrets, Merkle tree, fixed test vector                   |
| `@oilseal/core/networks`       | `src/networks.ts`       | Yes          | One entry per network: chain ID, RPC env var, explorer    |
| `@oilseal/core/contracts`      | `src/contracts.ts`      | Yes          | ABIs and addresses per chain, generated after each deploy |
| `@oilseal/core/db.server`      | `src/db.server.ts`      | No           | SQLite: batches and trees, hashes only, never secrets     |
| `@oilseal/core/chain.server`   | `src/chain.server.ts`   | No           | Proof, verify, Claimed events                             |
| `@oilseal/core/relayer.server` | `src/relayer.server.ts` | No           | Simulate then send, nonce manager                         |

## Adding a file

- If it touches SQLite, a private key or any Node only API, name it `*.server.ts`.
- Add it to the `exports` map in `package.json`, and to the table above.

## Tests

Run `pnpm test`. It runs every `*.test.ts` file under `src/`.
