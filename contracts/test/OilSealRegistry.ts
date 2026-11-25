import { network } from "hardhat";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, stringToHex } from "viem";

describe("OilSealRegistery", async function () {
  const { viem, networkHelpers } = await network.connect();
  const publicClient = await viem.getPublicClient();

  const SKU = stringToHex("OIL-10W40-1L", { size: 23 });
  const SKU2 = stringToHex("OIL-50W30-4L", { size: 23 });

  const secret = (n: number) => keccak256(stringToHex(`unit-${n}`));
  const unitHash = (s: `0x${string}`) => keccak256(s);

  async function deploxFixture() {
    const [admin, factory, relayer, stranger] = await viem.getWalletClients();
    const registry = await viem.deployContract("OilSealRegistry", [
      admin.account.address,
    ]);

    const FACTORY_ROLE = await registry.read.FACTORY_ROLE();
    const RELAYER_ROLE = await registry.read.RELAYER_ROLE();
    await registry.write.grantRole([FACTORY_ROLE, factory.account.address]);
    await registry.write.grantRole([RELAYER_ROLE, relayer.account.address]);
    return { registry, admin, factory, relayer, stranger };
  }

  it("valid claim succeeds. Verify returns claim time and SKU", async function () {
    const { registry, factory, relayer } =
      await networkHelpers.loadFixture(deploxFixture);

    // register unit by factory account
    const unitSecret = secret(1);
    await registry.write.registerUnits([[unitHash(unitSecret)], SKU], {
      account: factory.account,
    });

    // claim unit by relayer account behind the customer UI
    const txHash = await registry.write.claim(
      [unitSecret, "Jakarta Selatan", keccak256(stringToHex("device-1"))],
      { account: relayer.account },
    );

    const receipt = await publicClient.waitForTransactionReceipt({
      hash: txHash,
    });
    assert.equal(receipt.status, "success");

    // get block of the unit
    const block = await publicClient.getBlock({
      blockNumber: receipt.blockNumber,
    });

    // verify
    const [isRegistered, isClaimed, claimedAt, sku] =
      await registry.read.verify([unitSecret]);

    assert.equal(isRegistered, true);
    assert.equal(isClaimed, true);
    assert.equal(claimedAt, block.timestamp);
    assert.equal(sku, SKU);
  });
});
