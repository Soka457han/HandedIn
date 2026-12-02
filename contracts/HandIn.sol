// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external view returns (bool);
}

interface IQorePqcKeys {
    function pqcKeyStatus(address account)
        external view returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

/// Homework hand-in. Every teacher command is signed with ML-DSA-87 and checked
/// on chain by the pqcVerify precompile; the teacher's classical keys have no power here.
contract HandIn {
    IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);

    enum Op { Open, Extend, Enrol, Unenrol, EnrolWallet, RotateTeacherKey, UnenrolWallet } // append only: signed messages carry the index

    struct Assignment { uint64 deadline; bool open; bool selfEnrol; }

    bytes32 public teacherKeyHash;
    string public receipts; // bech32 address of the Native receipts contract
    uint256 public nonce;
    mapping(uint64 => Assignment) public assignments;
    mapping(bytes32 => bool) public enrolled;
    mapping(address => bool) public enrolledWallet;

    IQorePqcKeys internal constant PQC_KEYS = IQorePqcKeys(0x0000000000000000000000000000000000000a02);

    // pattern from qorechain/build-before-qday workshop-3/02-cross-vm, MIT
    address internal constant BRIDGE = 0x0000000000000000000000000000000000000901;
    uint8 internal constant NATIVE = 1;

    mapping(bytes32 => uint256) public studentNonce;
    uint256 public drills;
    mapping(uint64 => mapping(address => bool)) public walletHandedIn;

    // Unenrol revokes everywhere, self-enrol classes included, until the teacher enrols again.
    mapping(bytes32 => bool) public revoked;
    mapping(address => bool) public revokedWallet;
    uint8 public constant MAX_HANDINS = 3; // per key per assignment, so a stolen key can't spam receipts
    mapping(uint64 => mapping(bytes32 => uint8)) public handInCount;

    event Command(Op indexed op, uint256 nonce, bytes args);
    event HandedIn(uint64 indexed id, bytes32 indexed who, bytes32 indexed fileHash, bool wallet, bytes nativeReply);

    error BadTeacherSignature();
    error UnknownAssignment();
    error AlreadyOpen();
    error BadDeadline();
    error NotEnrolled();
    error Closed();
    error TooLate();
    error BadStudentSignature();
    error BridgeCallFailed(bytes reason);
    error BridgeNotActive();
    error BadNote();
    error NoPqcKey();
    error KeyNotProven();
    error AlreadyHandedIn();
    error KeyRevoked();
    error TooManyHandIns();
    error BadKeyHash();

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
            bytes32 k = abi.decode(args, (bytes32));
            if (k == 0) revert BadKeyHash();
            enrolled[k] = true;
            revoked[k] = false;
        } else if (op == Op.Unenrol) {
            bytes32 k = abi.decode(args, (bytes32));
            enrolled[k] = false;
            revoked[k] = true;
        } else if (op == Op.EnrolWallet) {
            address w = abi.decode(args, (address));
            enrolledWallet[w] = true;
            revokedWallet[w] = false;
        } else if (op == Op.RotateTeacherKey) {
            bytes32 k = abi.decode(args, (bytes32));
            if (k == 0) revert BadKeyHash(); // no key hashes to zero: the contract would be bricked
            teacherKeyHash = k;
        } else {
            address w = abi.decode(args, (address));
            enrolledWallet[w] = false;
            revokedWallet[w] = true;
        }
        emit Command(op, n, args);
    }

    function handInMessage(uint64 id, bytes32 fileHash, bytes32 keyHash, uint256 n) public view returns (bytes memory) {
        return abi.encodePacked("HandedIn:handin:v1", block.chainid, address(this), id, fileHash, keyHash, n);
    }

    function handIn(uint64 id, bytes32 fileHash, bytes calldata pubkey, bytes calldata sig)
        external returns (bytes memory reply)
    {
        Assignment memory a = assignments[id];
        if (!a.open) revert Closed();
        if (block.timestamp > a.deadline) revert TooLate();
        bytes32 k = keccak256(pubkey);
        if (revoked[k]) revert KeyRevoked();
        if (!enrolled[k] && !a.selfEnrol) revert NotEnrolled();
        uint8 c = handInCount[id][k];
        if (c >= MAX_HANDINS) revert TooManyHandIns();
        uint256 n = studentNonce[k];
        if (!PQC_VERIFY.pqcVerify(pubkey, sig, handInMessage(id, fileHash, k, n))) revert BadStudentSignature();
        studentNonce[k] = n + 1;
        handInCount[id][k] = c + 1;
        reply = _receipt(id, k, fileHash, false);
    }

    /// The student's own QoreX wallet, whose post-quantum key the chain has registered and proven.
    /// The first wallet receipt for an assignment is final; students can re-upload through handIn.
    function handInFromWallet(uint64 id, bytes32 fileHash) external returns (bytes memory reply) {
        Assignment memory a = assignments[id];
        if (!a.open) revert Closed();
        if (block.timestamp > a.deadline) revert TooLate();
        if (revokedWallet[msg.sender]) revert KeyRevoked();
        if (!enrolledWallet[msg.sender] && !a.selfEnrol) revert NotEnrolled();
        if (walletHandedIn[id][msg.sender]) revert AlreadyHandedIn();
        (bool registered,,, bool proven) = PQC_KEYS.pqcKeyStatus(msg.sender);
        if (!registered) revert NoPqcKey();
        if (!proven) revert KeyNotProven();
        walletHandedIn[id][msg.sender] = true;
        // left-aligned, so the note's w= shows the address's first 16 hex chars
        reply = _receipt(id, bytes32(bytes20(msg.sender)), fileHash, true);
    }

    /// Demo: the Native contract refuses, so the whole transaction (including `drills`) rolls back.
    function drillNativeRefuses() external {
        drills++;
        _callNative(bytes('{"fail":{}}'));
    }

    function note(uint64 id, bytes32 who, bytes32 fileHash, bool wallet) public pure returns (string memory) {
        return string.concat(
            "HANDIN a=", _dec(id), wallet ? " w=" : " k=", _hex(who, 16), " h=", _hex(fileHash, 64)
        );
    }

    function _receipt(uint64 id, bytes32 who, bytes32 fileHash, bool wallet) private returns (bytes memory reply) {
        bytes memory n = bytes(note(id, who, fileHash, wallet));
        _checkNote(n);
        reply = _callNative(bytes(string.concat('{"record":{"note":"', string(n), '"}}')));
        emit HandedIn(id, who, fileHash, wallet, reply);
    }

    function _callNative(bytes memory payload) private returns (bytes memory) {
        (bool ok, bytes memory ret) =
            BRIDGE.call(abi.encodeWithSignature("executeCrossVMCall(uint8,string,bytes)", NATIVE, receipts, payload));
        if (!ok) revert BridgeCallFailed(ret);
        if (ret.length == 0) revert BridgeNotActive();
        if (ret.length >= 64 && uint256(bytes32(ret)) == 32) return abi.decode(ret, (bytes));
        return ret;
    }

    function _checkNote(bytes memory n) private pure {
        if (n.length == 0 || n.length > 140) revert BadNote();
        for (uint256 i; i < n.length; ++i) {
            bytes1 b = n[i];
            if (b < 0x20 || b > 0x7e || b == '"' || b == "\\") revert BadNote();
        }
    }

    function _dec(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len; for (uint256 t = v; t != 0; t /= 10) len++;
        bytes memory b = new bytes(len);
        while (v != 0) { b[--len] = bytes1(uint8(48 + v % 10)); v /= 10; }
        return string(b);
    }

    function _hex(bytes32 v, uint256 chars) private pure returns (string memory) {
        bytes memory out = new bytes(chars);
        for (uint256 i; i < chars; ++i) {
            uint8 nib = uint8(v[i / 2]) >> (i % 2 == 0 ? 4 : 0) & 0xf;
            out[i] = bytes1(nib < 10 ? 48 + nib : 87 + nib);
        }
        return string(out);
    }
}
