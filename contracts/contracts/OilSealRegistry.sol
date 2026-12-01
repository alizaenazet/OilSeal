// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

contract OilSealRegistry is AccessControl {
    bytes32 public constant FACTORY_ROLE = keccak256("FACTORY_ROLE");
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // bottle of Oil lubricant
    struct Unit {
        bool isRegistered;
        uint64 claimedAt;
        bytes20 sku; // make it fit the slot in 32 bytes
    }

    mapping(bytes32 unitHash => Unit) public units;

    error EmptyUnits();
    error AlreadyRegistered();
    error UnknownUnit();
    error EmptySku();
    error AlreadyClaimed();

    event Claimed(bytes32 indexed unitHash, string city, bytes32 deviceHash, uint64 at);

    function registerUnits(bytes32[] calldata unitHashes, bytes20 sku) external onlyRole(FACTORY_ROLE) {
        if (unitHashes.length == 0) {
            revert EmptyUnits();
        }

        if (sku == bytes20(0)) {
            revert EmptySku();
        }

        for (uint256 i = 0; i < unitHashes.length; i++) {
            if (units[unitHashes[i]].isRegistered) {
                revert AlreadyRegistered();
            }
            units[unitHashes[i]] = Unit(true, 0, sku);
        }
    }

    function verify(bytes32 unitSecret)
        external
        view
        returns (bool isRegistered, bool isClaimed, uint64 claimedAt, bytes20 sku)
    {
        Unit storage _unit = units[keccak256(abi.encodePacked(unitSecret))];

        return (_unit.isRegistered, _unit.claimedAt != uint64(0), _unit.claimedAt, _unit.sku);
    }

    function claim(bytes32 secret, string calldata city, bytes32 deviceHash) external onlyRole(RELAYER_ROLE) {
        bytes32 hash = keccak256(abi.encodePacked(secret));
        Unit storage _unit = units[hash];

        if (!_unit.isRegistered) {
            revert UnknownUnit();
        }

        if (_unit.claimedAt != uint64(0)) {
            revert AlreadyClaimed();
        }

        uint64 claimedAt = uint64(block.timestamp);
        _unit.claimedAt = claimedAt;

        emit Claimed(hash, city, deviceHash, claimedAt);
    }
}
