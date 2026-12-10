// ABIs of the deployed contracts, copied from the contract packages; see
// src/abis/README.md.
import OffContract from "../../abis/Off.json";
import LifeformsContract from "../../abis/Lifeforms2.json";
import WildcardsContract from "../../abis/Wildcards.json";
import MirrorsContract from "../../abis/MirrorPiece.json";
import MemoryformsContract from "../../abis/Memoryforms.json";
import CharonContract from "../../abis/Charon.json";

import { polygonRpc, ethereumRpc } from "../web3";
import { makeContract, inputAddressFormatter } from "../web3compat";

// Utility methods to get contracts

function getContract(abi, address, network) {
  return makeContract(abi, address, network);
}

export function getOffContract(address) {
  return getContract(OffContract.abi, address, polygonRpc);
}

export function getLifeformsContract(address) {
  return getContract(LifeformsContract.abi, address, polygonRpc);
}

export function getWildcardsContract(address) {
  return getContract(WildcardsContract.abi, address, ethereumRpc);
}

export function getMirrorsContract(address) {
  return getContract(MirrorsContract.abi, address, polygonRpc);
}

export function getMemoryformsContract(address) {
  return getContract(MemoryformsContract.abi, address, ethereumRpc);
}

export function getCharonContract(address) {
  return getContract(CharonContract.abi, address, polygonRpc);
}

export async function isContract(address, network) {
  const code = await network.request("eth_getCode", [inputAddressFormatter(address), "latest"]);
  // A valid contract is a string with `0x` as a prefix. If no other characters
  // follow the prefix it is an invalid contract.
  if (/^0x.+/.test(code)) return true;
  return false;
}

export async function isOffContract() {
  return isContract(process.env.OFF_CONTRACT, polygonRpc);
}

export async function isLifeformsContract() {
  return isContract(process.env.LIFEFORMS_CONTRACT, polygonRpc);
}

export async function isWildcardssContract() {
  return isContract(process.env.WILDCARDS_CONTRACT, ethereumRpc);
}

export async function isMirrorsContract() {
  return isContract(process.env.MIRROR_CONTRACT, polygonRpc);
}

export async function isMemoryformsContract() {
  return isContract(process.env.MEMORYFORMS_CONTRACT, ethereumRpc);
}

export async function isCharonContract() {
  return isContract(process.env.CHARON_CONTRACT, polygonRpc);
}

export const offContract = getOffContract(process.env.OFF_CONTRACT);

export const lifeformsContract = getLifeformsContract(
  process.env.LIFEFORMS_CONTRACT
);

export const wildcardsContract = getWildcardsContract(
  process.env.WILDCARDS_CONTRACT
);

export const mirrorsContract = getMirrorsContract(process.env.MIRROR_CONTRACT);

export const memoryformsContract = getMemoryformsContract(process.env.MEMORYFORMS_CONTRACT);

export const charonContract = getCharonContract(process.env.CHARON_CONTRACT);
