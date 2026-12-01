// File fully Ai generated.
import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("OilSeal", (m) => {
  const admin = m.getAccount(0);

  // Design B: one Merkle root per batch. The system talks to this one.
  const merkle = m.contract("OilSealMerkle", [admin]);

  // Design A: one storage slot per bottle. Benchmark only.
  const registry = m.contract("OilSealRegistry", [admin]);

  return { merkle, registry };
});
