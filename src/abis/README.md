# Contract ABIs

The ABIs of the deployed contracts, copied from the npm packages that used to
be dependencies. The app only ever read the `abi` field, and installing those
packages pulled in Truffle, the Wormhole SDK and thousands of other modules
(many with known vulnerabilities) just to read these files.

The ABI of a deployed contract never changes, so these files should not need
updating. If a contract is redeployed with a new interface, replace its file
with the `abi` from the new build artifact.

| File | Copied from | Path in package | ABI entries |
|---|---|---|---|
| `Off.json` | `off-contracts@1.0.9` | `build/contracts/Off.json` | 54 |
| `Lifeforms2.json` | `lifeforms-contracts@1.0.2` | `build/contracts/Lifeforms2.json` | 51 |
| `Wildcards.json` | `wildcards-contracts@1.0.3` | `build/contracts/Wildcards.json` | 42 |
| `MirrorPiece.json` | `mirror-piece-contracts@1.0.3` | `build/contracts/MirrorPiece.json` | 44 |
| `Memoryforms.json` | `good-death-contracts@1.0.4` | `artifacts/contracts/Memoryforms.sol/Memoryforms.json` | 46 |
| `Charon.json` | `good-death-contracts@1.0.4` | `artifacts/contracts/Charon.sol/Charon.json` | 26 |
