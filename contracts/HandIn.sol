// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external view returns (bool);
}

/// Homework hand-in. Every teacher command is signed with ML-DSA-87 and checked
/// on chain by the pqcVerify precompile; the teacher's classical keys have no power here.
contract HandIn {
    IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);

    enum Op { Open, Extend, Enrol, Unenrol, EnrolWallet, RotateTeacherKey }

    struct Assignment { uint64 deadline; bool open; bool selfEnrol; }

    bytes32 public teacherKeyHash;
    string public receipts; // bech32 address of the Native receipts contract
    uint256 public nonce;
    mapping(uint64 => Assignment) public assignments;
    mapping(bytes32 => bool) public enrolled;
    mapping(address => bool) public enrolledWallet;

    event Command(Op indexed op, uint256 nonce);

    error BadTeacherSignature();
    error UnknownAssignment();
    error AlreadyOpen();
    error BadDeadline();

    constructor(bytes32 teacherKeyHash_, string memory receipts_) {
        teacherKeyHash = teacherKeyHash_;
        receipts = receipts_;
    }

    function commandMessage(Op op, bytes32 argsHash, uint256 nonce_) public view returns (bytes memory) {
        return abi.encodePacked("HandedIn:command:v1", block.chainid, address(this), uint8(op), argsHash, nonce_);
    }

    function command(Op op, bytes calldata args, bytes calldata pubkey, bytes calldata sig) external {
        uint256 n = nonce;
        if (keccak256(pubkey) != teacherKeyHash || !PQC_VERIFY.pqcVerify(pubkey, sig, commandMessage(op, keccak256(args), n))) {
            revert BadTeacherSignature();
        }
        nonce = n + 1;

        if (op == Op.Open) {
            (uint64 id, uint64 deadline, bool selfEnrol) = abi.decode(args, (uint64, uint64, bool));
            if (assignments[id].open) revert AlreadyOpen();
            if (deadline <= block.timestamp) revert BadDeadline();
            assignments[id] = Assignment(deadline, true, selfEnrol);
        } else if (op == Op.Extend) {
            (uint64 id, uint64 deadline) = abi.decode(args, (uint64, uint64));
            Assignment storage a = assignments[id];
            if (a.deadline == 0) revert UnknownAssignment();
            if (deadline <= block.timestamp || deadline <= a.deadline) revert BadDeadline();
            a.deadline = deadline;
        } else if (op == Op.Enrol) {
            enrolled[abi.decode(args, (bytes32))] = true;
        } else if (op == Op.Unenrol) {
            enrolled[abi.decode(args, (bytes32))] = false;
        } else if (op == Op.EnrolWallet) {
            enrolledWallet[abi.decode(args, (address))] = true;
        } else {
            teacherKeyHash = abi.decode(args, (bytes32));
        }
        emit Command(op, n);
    }
}
