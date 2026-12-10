// Chain access for the API and worker. This used web3.js 1.x; it now uses a
// small JSON-RPC client and ethers-based ports of the web3 helpers (see
// ./web3compat.js), with the same behaviour.
import { createRpc } from "./rpc";
import { privateKeyToAccount } from "./web3compat";

const {
  polygonNode,
  ethereumNode,
  offControllerPrivateKey,
  wildcardsControllerPrivateKey,
  memoryformsControllerPrivateKey,
  charonControllerPrivateKey,
} = require("../config");

export const polygonRpc = createRpc(polygonNode);

export const ethereumRpc = createRpc(ethereumNode);

export async function checkConnection() {
  const polygonTop = await polygonRpc.request("eth_getBlockByNumber", [
    "latest",
    false,
  ]);
  const ethereumTop = await ethereumRpc.request("eth_getBlockByNumber", [
    "latest",
    false,
  ]);
  const toNumber = (n) => (n === null ? null : Number(BigInt(n)));
  return toNumber(polygonTop.number) && toNumber(ethereumTop.number);
}

export const offController = privateKeyToAccount(offControllerPrivateKey);

export const wildcardsController = privateKeyToAccount(
  wildcardsControllerPrivateKey
);

export const memoryformsController = privateKeyToAccount(
  memoryformsControllerPrivateKey
);

export const charonController = privateKeyToAccount(charonControllerPrivateKey);
