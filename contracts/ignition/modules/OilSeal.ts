import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

// Deploys both OilSeal designs with the same admin. One module serves every
// network (Hardhat, Kurtosis, Sepolia, OP Sepolia); the network's first
// account is the deployer and becomes DEFAULT_ADMIN_ROLE on both contracts.
//
// Role grants (FACTORY_ROLE, RELAYER_ROLE) are deliberately left out: the
// admin actor does them (backlog card 16), so a redeploy never depends on
// which factory or relayer keys a network uses.
export default buildModule("OilSeal", (m) => {
  const admin = m.getAccount(0);

  // Design B: one Merkle root per batch. The system talks to this one.
  const merkle = m.contract("OilSealMerkle", [admin]);

  // Design A: one storage slot per bottle. Benchmark only.
  const registry = m.contract("OilSealRegistry", [admin]);

  return { merkle, registry };
});
