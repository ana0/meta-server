// Faithful ports of the web3.js 1.x helpers this API relied on, built on
// ethers v6 primitives.
//
// web3 1.x was removed because it pulled in unmaintained, vulnerable
// dependencies. Its outputs end up on chain (seeds feed the NFT artwork;
// signatures authorise mints), so these ports keep web3's exact behaviour,
// quirks included. test/web3compat.test.js checks them against outputs
// recorded from web3 1.10.4 (test/fixtures/web3-parity.json).
//
// Ported from web3-utils, web3-eth-accounts, web3-eth-abi and eth-lib, all
// LGPL-3.0 / MIT.

import {
  keccak256,
  getAddress,
  SigningKey,
  AbiCoder,
  Interface,
  ParamType,
} from "ethers";
import { secp256k1 } from "@noble/curves/secp256k1";

const SHA3_NULL_S =
  "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";

// ---------------------------------------------------------------------------
// web3-utils

export function isHexStrict(hex) {
  return (
    (typeof hex === "string" || typeof hex === "number") &&
    /^(-)?0x[0-9a-f]*$/i.test(hex)
  );
}

// keccak256 as web3.utils.sha3: 0x-hex strings are hashed as bytes, anything
// else as UTF-8 text; the hash of empty input is reported as null.
export function sha3(value) {
  let bytes;
  if (isHexStrict(value) && /^0x/i.test(value.toString())) {
    // @ethereumjs/util toBuffer: lowercase 0x prefix only, odd length padded.
    if (!/^0x[0-9A-Fa-f]*$/.test(value)) {
      throw new Error(
        `Cannot convert string to buffer. toBuffer only supports 0x-prefixed hex strings and this string was given: ${value}`
      );
    }
    let hex = value.slice(2);
    if (hex.length % 2) hex = `0${hex}`;
    bytes = Buffer.from(hex, "hex");
  } else if (typeof value === "string") {
    bytes = Buffer.from(value, "utf-8");
  } else {
    throw new Error(`sha3: unsupported input ${typeof value}`);
  }
  const result = keccak256(bytes);
  return result === SHA3_NULL_S ? null : result;
}

export function checkAddressChecksum(address) {
  address = address.replace(/^0x/i, "");
  const addressHash = sha3(address.toLowerCase()).replace(/^0x/i, "");
  for (let i = 0; i < 40; i++) {
    if (
      (parseInt(addressHash[i], 16) > 7 &&
        address[i].toUpperCase() !== address[i]) ||
      (parseInt(addressHash[i], 16) <= 7 &&
        address[i].toLowerCase() !== address[i])
    ) {
      return false;
    }
  }
  return true;
}

export function isAddress(address) {
  if (!/^(0x)?[0-9a-f]{40}$/i.test(address)) {
    return false;
  }
  if (
    /^(0x|0X)?[0-9a-f]{40}$/.test(address) ||
    /^(0x|0X)?[0-9A-F]{40}$/.test(address)
  ) {
    return true;
  }
  return checkAddressChecksum(address);
}

export function toChecksumAddress(address) {
  if (typeof address === "undefined") return "";
  if (!/^(0x)?[0-9a-f]{40}$/i.test(address)) {
    throw new Error(
      `Given address "${address}" is not a valid Ethereum address.`
    );
  }
  return getAddress(`0x${address.toLowerCase().replace(/^0x/i, "")}`);
}

// web3-core-helpers inputAddressFormatter (without the IBAN branch).
export function inputAddressFormatter(address) {
  if (isAddress(address)) {
    return `0x${address.toLowerCase().replace("0x", "")}`;
  }
  throw new Error(
    `Provided address ${address} is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.`
  );
}

// The `utf8` package's encode(): UTF-8, but lone surrogates are an error.
function utf8Encode(str) {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        continue;
      }
    }
    if (c >= 0xd800 && c <= 0xdfff) {
      throw new Error(
        `Lone surrogate U+${c.toString(16).toUpperCase()} is not a scalar value`
      );
    }
  }
  return Buffer.from(str, "utf8");
}

export function utf8ToHex(str) {
  let bytes = utf8Encode(str);
  // web3 strips \u0000 padding from either side.
  let start = 0;
  let end = bytes.length;
  while (start < end && bytes[start] === 0) start++;
  while (end > start && bytes[end - 1] === 0) end--;
  bytes = bytes.subarray(start, end);
  return `0x${bytes.toString("hex")}`;
}

export function hexToBytes(hex) {
  hex = hex.toString(16);
  if (!isHexStrict(hex)) {
    throw new Error(`Given value "${hex}" is not a valid hex string.`);
  }
  hex = hex.replace(/^0x/i, "");
  const bytes = [];
  for (let c = 0; c < hex.length; c += 2)
    bytes.push(parseInt(hex.slice(c, c + 2), 16));
  return bytes;
}

function leftPad(string, chars, sign) {
  const hasPrefix = /^0x/i.test(string) || typeof string === "number";
  string = string.toString(16).replace(/^0x/i, "");
  const padding =
    chars - string.length + 1 >= 0 ? chars - string.length + 1 : 0;
  return (
    (hasPrefix ? "0x" : "") + new Array(padding).join(sign || "0") + string
  );
}

function rightPad(string, chars, sign) {
  const hasPrefix = /^0x/i.test(string) || typeof string === "number";
  string = string.toString(16).replace(/^0x/i, "");
  const padding =
    chars - string.length + 1 >= 0 ? chars - string.length + 1 : 0;
  return (
    (hasPrefix ? "0x" : "") + string + new Array(padding).join(sign || "0")
  );
}

// number-to-bn 1.7.0, as used by web3.utils.toBN, returning a BigInt.
function numberToBigInt(arg) {
  if (typeof arg === "string" || typeof arg === "number") {
    let multiplier = 1n;
    const formatted = String(arg).toLowerCase().trim();
    const isHexPrefixed =
      formatted.substr(0, 2) === "0x" || formatted.substr(0, 3) === "-0x";
    const strip = (s) => (s.slice(0, 2) === "0x" ? s.slice(2) : s);
    let stringArg = strip(formatted);
    if (stringArg.substr(0, 1) === "-") {
      stringArg = strip(stringArg.slice(1));
      multiplier = -1n;
    }
    stringArg = stringArg === "" ? "0" : stringArg;
    if (
      (!stringArg.match(/^-?[0-9]+$/) && stringArg.match(/^[0-9A-Fa-f]+$/)) ||
      stringArg.match(/^[a-fA-F]+$/) ||
      (isHexPrefixed === true && stringArg.match(/^[0-9A-Fa-f]+$/))
    ) {
      return BigInt(`0x${stringArg}`) * multiplier;
    }
    if (
      (stringArg.match(/^-?[0-9]+$/) || stringArg === "") &&
      isHexPrefixed === false
    ) {
      return BigInt(stringArg) * multiplier;
    }
  }
  throw new Error(
    `Error: [number-to-bn] while converting number ${JSON.stringify(
      arg
    )} to BN.js instance, error: invalid number value. Value must be an integer, hex string, BN or BigNumber instance. Note, decimals are not supported. Given value: "${arg}"`
  );
}

function numberToHex(value) {
  if (value === null || value === undefined) return value;
  if (!isFinite(value) && !isHexStrict(value)) {
    throw new Error(`Given input "${value}" is not a number.`);
  }
  const n = numberToBigInt(value);
  return n < 0n ? `-0x${(-n).toString(16)}` : `0x${n.toString(16)}`;
}

// web3.utils.toHex for the value kinds soliditySha3 can be given here.
function toHex(value, returnType) {
  if (isAddress(value)) {
    return returnType
      ? "address"
      : `0x${value.toLowerCase().replace(/^0x/i, "")}`;
  }
  if (typeof value === "boolean") {
    return returnType ? "bool" : value ? "0x01" : "0x00";
  }
  if (typeof value === "object" || typeof value === "bigint") {
    // Buffers, BN and plain objects are never passed here.
    throw new Error(`soliditySha3: unsupported argument type ${typeof value}`);
  }
  if (typeof value === "string") {
    if (value.indexOf("-0x") === 0 || value.indexOf("-0X") === 0) {
      return returnType ? "int256" : numberToHex(value);
    }
    if (value.indexOf("0x") === 0 || value.indexOf("0X") === 0) {
      return returnType ? "bytes" : value;
    }
    if (!isFinite(value)) {
      return returnType ? "string" : utf8ToHex(value);
    }
  }
  return returnType ? (value < 0 ? "int256" : "uint256") : numberToHex(value);
}

function bitLength(n) {
  const abs = n < 0n ? -n : n;
  return abs === 0n ? 0 : abs.toString(2).length;
}

function parseNumber(arg) {
  if (typeof arg === "string") {
    if (isHexStrict(arg)) {
      const neg = arg.startsWith("-");
      const digits = arg.replace(/0x/i, "").replace(/^-/, "");
      const n = digits === "" ? 0n : BigInt(`0x${digits}`);
      return neg ? -n : n;
    }
    return BigInt(arg);
  }
  if (typeof arg === "number") return BigInt(arg);
  throw new Error(`${arg} is not a number`);
}

function solidityPack(type, value) {
  if (type === "bytes") {
    if (value.replace(/^0x/i, "").length % 2 !== 0) {
      throw new Error(`Invalid bytes characters ${value.length}`);
    }
    return value;
  }
  const size = 256;
  const num = parseNumber(value);
  if (bitLength(num) > size) {
    throw new Error(
      `Supplied ${
        type.startsWith("uint") ? "uint" : "int"
      } exceeds width: ${size} vs ${bitLength(num)}`
    );
  }
  if (type === "uint256") {
    if (num < 0n)
      throw new Error(`Supplied uint ${num.toString()} is negative`);
    return leftPad(num.toString(16), 64);
  }
  // int256
  if (num < 0n) return ((1n << 256n) + num).toString(16);
  return leftPad(num.toString(16), 64);
}

function processSoliditySha3Arg(arg) {
  if (Array.isArray(arg)) {
    throw new Error("Autodetection of array types is not supported.");
  }
  let type = toHex(arg, true);
  const value = toHex(arg);
  if (!type.startsWith("int") && !type.startsWith("uint")) {
    type = "bytes";
  }
  // String.prototype.replace with a string pattern: the first "0x" only.
  return solidityPack(type, value).toString("hex").replace("0x", "");
}

// web3.utils.soliditySha3 with auto-detected types (numbers -> uint256 or
// int256, addresses and 0x strings -> bytes, other strings -> UTF-8 bytes).
export function soliditySha3(...args) {
  return sha3(`0x${args.map(processSoliditySha3Arg).join("")}`);
}

// ---------------------------------------------------------------------------
// web3-eth-accounts

export function hashMessage(data) {
  const messageHex = isHexStrict(data) ? data : utf8ToHex(data);
  // Buffer.from(array) stores each entry & 0xff (NaN -> 0), as web3 does.
  const messageBuffer = Buffer.from(hexToBytes(messageHex));
  const preamble = Buffer.from(
    `\x19Ethereum Signed Message:\n${messageBuffer.length}`
  );
  return keccak256(Buffer.concat([preamble, messageBuffer]));
}

function normalizePrivateKey(privateKey) {
  if (!privateKey.startsWith("0x")) {
    privateKey = `0x${privateKey}`;
  }
  if (privateKey.length !== 66) {
    throw new Error("Private key must be 32 bytes long");
  }
  return privateKey;
}

export function privateKeyToAccount(privateKey) {
  privateKey = normalizePrivateKey(privateKey);
  const signingKey = new SigningKey(privateKey);
  const publicKey = signingKey.publicKey; // 0x04 || x || y
  const address = getAddress(
    `0x${keccak256(`0x${publicKey.slice(4)}`).slice(-40)}`
  );
  return { address, privateKey };
}

// accounts.sign(data, privateKey).signature: EIP-191 over hashMessage(data);
// a 0x-hex string is signed as raw bytes, anything else as UTF-8 text.
export function sign(data, privateKey) {
  privateKey = normalizePrivateKey(privateKey);
  const hash = hashMessage(data);
  return new SigningKey(privateKey).sign(hash).serialized;
}

// elliptic's EC.recoverPubKey (as eth-lib used it, j in {0, 1}), on noble's
// curve. Unlike ethers' Signature or noble's own recovery it takes r and s
// as given: high-s signatures and values >= n are accepted, as in web3.
const { n: N, Fp } = secp256k1.CURVE;
const P = Fp.ORDER;
const mod = (a, m) => ((a % m) + m) % m;
function powMod(base, exp, m) {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}
function ecRecoverLikeElliptic(e, r, s, j) {
  // pointFromX(r, odd): r is reduced mod p, the point must be on the curve.
  const x = mod(r, P);
  const y2 = mod(x * x * x + 7n, P);
  let y = powMod(y2, (P + 1n) / 4n, P);
  if (mod(y * y - y2, P) !== 0n) throw new Error("invalid point");
  // eslint-disable-next-line no-bitwise
  if ((y & 1n) !== BigInt(j & 1)) y = P - y;
  if (mod(r, N) === 0n) throw new Error("Invalid signature");
  const rInv = powMod(r, N - 2n, N);
  const s1 = mod((N - e) * rInv, N);
  const s2 = mod(s * rInv, N);
  const R = secp256k1.ProjectivePoint.fromAffine({ x, y });
  const Q = secp256k1.ProjectivePoint.BASE.multiplyAndAddUnsafe(R, s1, s2);
  if (!Q) throw new Error("Invalid signature");
  const publicKey = Q.toHex(false).slice(2);
  return getAddress(`0x${keccak256(`0x${publicKey}`).slice(-40)}`);
}

// eth-lib's hex slicing, which assumes a 2-character prefix.
const bytesLength = (a) => (a.length - 2) / 2;
const bytesSlice = (i, j, bs) => `0x${bs.slice(i * 2 + 2, j * 2 + 2)}`;
const bytesToNumber = (a) => parseInt(a.slice(2), 16);

// accounts.recover(message, signature).
export function recover(message, signature) {
  const hash = hashMessage(message);
  const vals = [
    bytesSlice(64, bytesLength(signature), signature),
    bytesSlice(0, 32, signature),
    bytesSlice(32, 64, signature),
  ];
  const v = bytesToNumber(vals[0]);
  const r = vals[1].slice(2);
  const s = vals[2].slice(2);
  // eth-lib: "odd vals mean v=0"; 27/28, 0/1 and EIP-155 values all work.
  const j = v < 2 ? v : 1 - (v % 2);
  // eslint-disable-next-line no-bitwise
  if ((3 & j) !== j) {
    throw new Error("The recovery param is more than two bits");
  }
  if (!/^[0-9a-fA-F]{64}$/.test(r) || !/^[0-9a-fA-F]{64}$/.test(s)) {
    throw new Error("Invalid signature");
  }
  return ecRecoverLikeElliptic(
    BigInt(hash),
    BigInt(`0x${r}`),
    BigInt(`0x${s}`),
    j
  );
}

// ---------------------------------------------------------------------------
// web3-eth-abi / web3-eth-contract

const abiCoder = AbiCoder.defaultAbiCoder();

const NOT_VALID =
  "Returned values aren't valid, did it run Out of Gas? You might also see this error if you are not using the correct ABI for the contract you are retrieving data from, requesting data from a block number that does not exist, or querying a node which is not fully synced.";

// abi.formatParam for the parameter types the contracts here take.
function formatParam(type, param) {
  if (typeof param === "bigint") return param.toString(10);
  const num = type.match(/^(u?int)([0-9]*)$/);
  if (num) {
    const size = parseInt(num[2] || "256", 10);
    if (size / 8 < param.length) {
      param = param.startsWith("-")
        ? `-${leftPad(param.substring(1), size)}`
        : leftPad(param, size);
    }
  }
  const bytes = type.match(/^bytes([0-9]*)$/);
  if (bytes) {
    const size = parseInt(bytes[1], 10);
    if (size) {
      let maxSize = size * 2;
      if (param.substring(0, 2) === "0x") maxSize += 2;
      if (param.length < maxSize) param = rightPad(param, size * 2);
    }
    if (param.length % 2 === 1) param = `0x0${param.substring(2)}`;
  }
  return param;
}

// ethers v6 words ABI errors as v5 did, apart from the version tags (and a
// buffer= detail on out-of-bounds reads). Some of these messages reach API
// responses, so restore web3's (ethers v5's) wording.
const V6_VERSION = /version=6\.\d+\.\d+/;
function asV5Error(err, kind) {
  if (!err || typeof err.message !== "string" || !V6_VERSION.test(err.message))
    return err;
  let message = err.message;
  if (
    kind === "encode" &&
    /^(bad address checksum|invalid address) \(argument="address"/.test(message)
  ) {
    message = message
      .replace(V6_VERSION, "version=address/5.8.0")
      .replace(V6_VERSION, "version=abi/5.8.0");
  } else if (kind === "decode") {
    message = message
      .replace(/\(buffer=0x[0-9a-fA-F]*, /, "(")
      .replace(V6_VERSION, "version=abi/5.8.0");
  } else {
    return err;
  }
  const v5 = new Error(message);
  v5.code = err.code;
  return v5;
}

// web3 decodes integers as decimal strings.
function coerce(type, value) {
  if (/^u?int/.test(type) && typeof value === "bigint") return value.toString();
  return value;
}

// A stand-in for web3's `new web3.eth.Contract(abi, address)`, covering
// contract.options.address and contract.methods.name(...args).encodeABI() /
// .call() / .send().
export function makeContract(abi, address, rpc) {
  const iface = new Interface(abi);
  const options = {
    address: address ? toChecksumAddress(inputAddressFormatter(address)) : null,
  };

  const method = (name, args) => {
    const candidates = abi.filter(
      (e) => e.type === "function" && e.name === name
    );
    const match =
      candidates.find((e) => e.inputs.length === args.length) || candidates[0];
    const fragment = iface.getFunction(
      `${name}(${match.inputs
        .map((p) => ParamType.from(p).format("sighash"))
        .join(",")})`
    );
    if (args.length !== fragment.inputs.length) {
      throw new Error(
        `Invalid number of parameters for "${name}". Got ${args.length} expected ${fragment.inputs.length}!`
      );
    }
    const encodeABI = () => {
      const types = fragment.inputs.map((p) => p.type);
      const params = args.map((p, i) => formatParam(types[i], p));
      try {
        return (
          fragment.selector + abiCoder.encode(fragment.inputs, params).slice(2)
        );
      } catch (err) {
        throw asV5Error(err, "encode");
      }
    };
    const decode = (returnValues) => {
      if (!returnValues) return null;
      const bytes =
        returnValues.length >= 2 ? returnValues.slice(2) : returnValues;
      const outputs = fragment.outputs;
      if (outputs.length > 0 && (!bytes || bytes === "0x" || bytes === "0X")) {
        throw new Error(NOT_VALID);
      }
      let res;
      try {
        res = abiCoder.decode(outputs, `0x${bytes.replace(/0x/i, "")}`);
      } catch (err) {
        throw asV5Error(err, "decode");
      }
      const result = {};
      outputs.forEach((output, i) => {
        let value = coerce(output.type, res[i]);
        if (value === "0x" && output.type !== "string") value = null;
        result[i] = value;
        if (output.name) result[output.name] = value;
      });
      return outputs.length === 1 ? result[0] : result;
    };
    return {
      encodeABI,
      call: async () => {
        if (!options.address) {
          throw new Error(
            "This contract object doesn't have address set yet, please set an address first."
          );
        }
        const data = encodeABI();
        const result = await rpc.request("eth_call", [
          // web3's key order: data, then to.
          { data, to: inputAddressFormatter(options.address) },
          "latest",
        ]);
        return decode(result);
      },
      send: async () => {
        throw new Error(
          'No "from" address specified in neither the given options, nor the default options.'
        );
      },
    };
  };

  const methods = {};
  abi
    .filter((e) => e.type === "function")
    .forEach((e) => {
      methods[e.name] = (...args) => method(e.name, args);
    });

  return { options, methods };
}
