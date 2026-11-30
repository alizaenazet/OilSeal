// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

contract OilSealMerkle is AccessControl {
    struct Batch {
        bytes32 root;
        uint32 count;
        uint64 registeredAt;
        bytes23 sku;
    }
    bytes32 public constant FACTORY_ROLE = keccak256("FACTORY_ROLE");
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    mapping(bytes32 => Batch) public batches;
    mapping(bytes32 => mapping(uint256 => uint64)) public claimedAt;

    error BatchExists();
    error EmptyRoot();
    error EmptyCount();
    error EmptySku();
    error InvalidProof();
    error AlreadyClaimed();

    event BatchRegistered(bytes32 indexed batchId, bytes32 root, uint32 count, bytes23 sku, address registeredBy);
    event Claimed(bytes32 indexed batchId, uint256 indexed unitId, string city, bytes32 deviceHash, uint64 at);

    function registerBatch(bytes32 batchId, bytes32 root, uint32 count, bytes23 sku) external onlyRole(FACTORY_ROLE) {
        if (root == bytes32(0)) revert EmptyRoot();
        if (count == uint32(0)) revert EmptyCount();
        if (sku == bytes23(0)) revert EmptySku();
        if (batches[batchId].registeredAt != uint64(0)) revert BatchExists();

        batches[batchId] = Batch(root, count, uint64(block.timestamp), sku);

        emit BatchRegistered(batchId, root, count, sku, msg.sender);
    }

    // helper function to be able verify and match with offchain markle tree leaf.
    function _leaf(bytes32 batchId, uint256 unitId, bytes32 secret) private pure returns (bytes32) {
        bytes32 secretHash = keccak256(abi.encodePacked(secret));
        return keccak256(bytes.concat(keccak256(abi.encodePacked(batchId, unitId, secretHash))));
    }

    function verify(bytes32 batchId, uint256 unitId, bytes32 secret, bytes32[] calldata proof)
        public
        view
        returns (bool valid, bool claimed, uint64 claimedAt_, bytes23 sku)
    {
        Batch storage _batch = batches[batchId];
        if (_batch.registeredAt == uint64(0) || unitId >= _batch.count) {
            return (false, false, uint64(0), bytes23(0));
        }

        bool isGoodProof = MerkleProof.verifyCalldata(proof, _batch.root, _leaf(batchId, unitId, secret));

        if (!isGoodProof) {
            return (false, false, uint64(0), bytes23(0));
        }

        uint64 at = claimedAt[batchId][unitId];

        return (isGoodProof, at != 0, at, _batch.sku);
    }

    function claim(
        bytes32 batchId,
        uint256 unitId,
        bytes32 secret,
        bytes32[] calldata proof,
        string calldata city,
        bytes32 deviceHash
    ) external onlyRole(RELAYER_ROLE) {
        Batch storage _batch = batches[batchId];
        if (_batch.registeredAt == uint64(0) || unitId >= _batch.count) {
            revert InvalidProof();
        }
        if (claimedAt[batchId][unitId] != 0) revert AlreadyClaimed();

        bool isGoodProof = MerkleProof.verifyCalldata(proof, batches[batchId].root, _leaf(batchId, unitId, secret));
        if (!isGoodProof) revert InvalidProof();

        uint64 at = uint64(block.timestamp);
        claimedAt[batchId][unitId] = at;
        emit Claimed(batchId, unitId, city, deviceHash, at);
    }
}

