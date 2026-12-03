import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const dbPath = resolve(process.env.OILSEAL_DB_PATH ?? "./data/oilseal.sqlite");

const g = globalThis as unknown as { __oilsealDB?: Database.Database };

function openDB(): Database.Database {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);

  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      sku   TEXT PRIMARY KEY,
      name  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batches (
      chain_id         INTEGER NOT NULL,
      batch_id         TEXT    NOT NULL,   -- bytes32 hex, lowercase
      batch_no         TEXT    NOT NULL,   -- e.g. "JKT-2026-12-001"
      sku              TEXT    NOT NULL REFERENCES products(sku),
      count            INTEGER NOT NULL CHECK (count > 0),
      root             TEXT    NOT NULL, -- bytes32 hex
      tree_json        TEXT    NOT NULL,  -- treeToJson output, no secrets
      status           TEXT    NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'registered')),
      tx_hash          TEXT,  -- NULL until registered
      registered_block INTEGER, -- NULL until registered
      factory_address  TEXT,  -- NULL until registered
      created_at       INTEGER NOT NULL, -- unix ms, from Date.now()
      PRIMARY KEY (chain_id, batch_id)
    );
  `);

  return db;
}

export const db = (g.__oilsealDB ??= openDB());

export function saveProduct(sku: string, name: string): void {
  db.prepare(
    `INSERT INTO products (sku, name) VALUES (?, ?)
     ON CONFLICT(sku) DO UPDATE SET name = excluded.name`,
  ).run(sku, name);
}

export function getProductName(sku: string): string | undefined {
  const row = db.prepare("SELECT name FROM products WHERE sku = ?").get(sku) as
    { name: string } | undefined;
  return row?.name;
}

export type BatchStatus = "pending" | "registered";

export interface BatchSummary {
  chainId: number;
  batchId: string;
  batchNo: string;
  sku: string;
  count: number;
  root: string;
  status: BatchStatus;
  txHash: string | null;
  registeredBlock: number | null;
  factoryAddress: string | null;
  createdAt: number;
}

export interface Batch extends BatchSummary {
  treeJson: string; // treeToJson output: [batchId, unitId, secretHash], no secrets
}

interface BatchRow {
  chain_id: number;
  batch_id: string;
  batch_no: string;
  sku: string;
  count: number;
  root: string;
  tree_json: string;
  status: BatchStatus;
  tx_hash: string | null;
  registered_block: number | null;
  factory_address: string | null;
  created_at: number;
}

function toSummary(r: BatchRow): BatchSummary {
  return {
    chainId: r.chain_id,
    batchId: r.batch_id,
    batchNo: r.batch_no,
    sku: r.sku,
    count: r.count,
    root: r.root,
    status: r.status,
    txHash: r.tx_hash,
    registeredBlock: r.registered_block,
    factoryAddress: r.factory_address,
    createdAt: r.created_at,
  };
}

export function saveBatch(input: {
  chainId: number;
  batchId: string;
  batchNo: string;
  sku: string;
  count: number;
  root: string;
  treeJson: string;
}): void {
  // Insert as 'pending'. If the same batch is saved again while it is still
  // pending (e.g. the operator rejected the MetaMask popup and retries),
  // replace it. A registered batch is never touched.
  const result = db
    .prepare(
      `INSERT INTO batches
         (chain_id, batch_id, batch_no, sku, count, root, tree_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
       ON CONFLICT(chain_id, batch_id) DO UPDATE SET
         batch_no  = excluded.batch_no,
         sku       = excluded.sku,
         count     = excluded.count,
         root      = excluded.root,
         tree_json = excluded.tree_json
       WHERE batches.status = 'pending'`,
    )
    .run(
      input.chainId,
      input.batchId.toLowerCase(),
      input.batchNo,
      input.sku,
      input.count,
      input.root.toLowerCase(),
      input.treeJson,
      Date.now(),
    );

  if (result.changes === 0) {
    throw new Error(
      `Batch ${input.batchId} on chain ${input.chainId} is already registered`,
    );
  }
}

export function markRegistered(input: {
  chainId: number;
  batchId: string;
  txHash: string;
  registeredBlock: number | bigint; // viem returns bigint for block numbers
  factoryAddress: string;
}): void {
  const result = db
    .prepare(
      `UPDATE batches
          SET status = 'registered',
              tx_hash = ?,
              registered_block = ?,
              factory_address = ?
        WHERE chain_id = ? AND batch_id = ?`,
    )
    .run(
      input.txHash.toLowerCase(),
      Number(input.registeredBlock),
      input.factoryAddress.toLowerCase(),
      input.chainId,
      input.batchId.toLowerCase(),
    );

  if (result.changes === 0) {
    throw new Error(`Unknown batch ${input.batchId} on chain ${input.chainId}`);
  }
}

export function getBatch(chainId: number, batchId: string): Batch | undefined {
  const row = db
    .prepare("SELECT * FROM batches WHERE chain_id = ? AND batch_id = ?")
    .get(chainId, batchId.toLowerCase()) as BatchRow | undefined;
  return row ? { ...toSummary(row), treeJson: row.tree_json } : undefined;
}

export function listBatches(chainId: number): BatchSummary[] {
  // tree_json is large for 10,000 units
  // and a list screen doesn't need it.
  const rows = db
    .prepare(
      `SELECT chain_id, batch_id, batch_no, sku, count, root, status,
              tx_hash, registered_block, factory_address, created_at
         FROM batches
        WHERE chain_id = ?
        ORDER BY created_at DESC`,
    )
    .all(chainId) as Omit<BatchRow, "tree_json">[];
  return rows.map((r) => toSummary({ ...r, tree_json: "" }));
}
