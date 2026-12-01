// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Test-only stand-in for the QoreChain cross-VM bridge, whose runtime code is
/// copied to 0x..0901 in the tests. Replies {"id":N} with N counting up, keeps
/// the last payload, and reverts when the payload is exactly {"fail":{}}.
contract MockBridge {
    uint256 public counter;
    bytes public lastPayload;

    error NativeRefused();

    function executeCrossVMCall(uint8, string calldata, bytes calldata payload) external returns (bytes memory) {
        if (keccak256(payload) == keccak256(bytes('{"fail":{}}'))) revert NativeRefused();
        lastPayload = payload;
        return abi.encode(bytes(string.concat('{"id":', _str(++counter), "}")));
    }

    function _str(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 n; for (uint256 t = v; t != 0; t /= 10) n++;
        bytes memory b = new bytes(n);
        while (v != 0) { b[--n] = bytes1(uint8(48 + v % 10)); v /= 10; }
        return string(b);
    }
}
