// A fake Ethereum JSON-RPC node.
//
// It answers contract reads (eth_call) with deterministic values derived from
// the calldata, so a change in how arguments are ABI-encoded shows up as a
// different hash, signature or seed in the golden files. It also records the
// raw signed transactions the worker broadcasts.
//
// It is library-agnostic: it answers the housekeeping calls web3.js and
// ethers.js make, so the same tests pin behaviour across a library swap.

const http = require("http");
const { ethers } = require("ethers");

const { CONTRACTS } = require("./env");

const ZERO_HASH = `0x${"00".repeat(32)}`;
const coder = ethers.AbiCoder.defaultAbiCoder();
const sel = (sig) => ethers.id(sig).slice(0, 10);

// Token ids the fake chain reports as not existing (getSeed -> zero hash).
const MISSING_LIFEFORMS = new Set([404n]);
// Lifeforms whose on-chain record is empty, so the gravedigger acts on them.
const DEAD_LIFEFORMS = new Set([7n]);
// Mirror mintcodes (as plain strings) that are already used on chain.
const USED_MIRROR_CODES = new Set(["mirror-used"]);
// Owner the fake chain reports for every OFF token.
const OFF_OWNER = "0x00000000000000000000000000000000000b0b01";

const derived = (label, data) =>
  ethers.keccak256(ethers.concat([ethers.toUtf8Bytes(label), data]));

function answerCall(to, data) {
  const selector = data.slice(0, 10);
  const args = `0x${data.slice(10)}`;
  const addr = (to || "").toLowerCase();

  // getMessageHash on any contract: a hash of the full calldata.
  if (
    [
      sel("getMessageHash(address,uint256,uint256,uint256)"),
      sel("getMessageHash(address,uint256,uint256)"),
      sel("getMessageHash(string,address,uint256)"),
    ].includes(selector)
  ) {
    return derived("messageHash", data);
  }

  if (addr === CONTRACTS.LIFEFORMS_CONTRACT.toLowerCase()) {
    if (selector === sel("getSeed(uint256)")) {
      const [tokenId] = coder.decode(["uint256"], args);
      return MISSING_LIFEFORMS.has(tokenId) ? ZERO_HASH : derived("seed", data);
    }
    if (selector === sel("getLifeform(uint256)")) {
      const [tokenId] = coder.decode(["uint256"], args);
      const dead = DEAD_LIFEFORMS.has(tokenId);
      return coder.encode(
        ["string", "address", "uint256", "uint256", "bytes32"],
        [
          dead ? "" : `ipfs://lifeform/${tokenId}`,
          dead ? ethers.ZeroAddress : OFF_OWNER,
          dead ? 0 : 1700000000,
          dead ? 0 : 1700000000,
          dead ? ZERO_HASH : derived("seed", data),
        ]
      );
    }
  }

  if (addr === CONTRACTS.MIRROR_CONTRACT.toLowerCase()) {
    if (selector === sel("mintcodes(bytes32)")) {
      const [hash] = coder.decode(["bytes32"], args);
      const used = [...USED_MIRROR_CODES].some(
        (c) => ethers.solidityPackedKeccak256(["string"], [c]) === hash
      );
      return coder.encode(["bool"], [!used]);
    }
  }

  if (addr === CONTRACTS.OFF_CONTRACT.toLowerCase()) {
    if (selector === sel("ownerOf(uint256)")) {
      return coder.encode(["address"], [OFF_OWNER]);
    }
  }

  throw new Error(`fakeRpc: unhandled eth_call to ${to} selector ${selector}`);
}

const BLOCK = {
  number: "0x10",
  hash: `0x${"11".repeat(32)}`,
  parentHash: `0x${"10".repeat(32)}`,
  nonce: "0x0000000000000000",
  sha3Uncles: `0x${"00".repeat(32)}`,
  logsBloom: `0x${"00".repeat(256)}`,
  transactionsRoot: `0x${"00".repeat(32)}`,
  stateRoot: `0x${"00".repeat(32)}`,
  receiptsRoot: `0x${"00".repeat(32)}`,
  miner: ethers.ZeroAddress,
  difficulty: "0x0",
  totalDifficulty: "0x0",
  extraData: "0x",
  size: "0x0",
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x65000000",
  baseFeePerGas: "0x3b9aca00", // 1 gwei
  transactions: [],
  uncles: [],
};

function startFakeNode(name, chainId) {
  const calls = []; // every eth_call: { net, to, data }
  const rawTxs = []; // every broadcast transaction
  const receipts = new Map();

  function handle(method, params) {
    switch (method) {
      case "eth_chainId":
        return ethers.toQuantity(chainId);
      case "net_version":
        return String(chainId);
      case "eth_blockNumber":
        return BLOCK.number;
      case "eth_getBlockByNumber":
      case "eth_getBlockByHash":
        return BLOCK;
      case "eth_gasPrice":
        return "0x77359400"; // 2 gwei
      case "eth_maxPriorityFeePerGas":
        return "0x59682f00"; // 1.5 gwei
      case "eth_feeHistory":
        return {
          oldestBlock: BLOCK.number,
          baseFeePerGas: [BLOCK.baseFeePerGas, BLOCK.baseFeePerGas],
          gasUsedRatio: [0.5],
          reward: [["0x59682f00"]],
        };
      case "eth_estimateGas":
        return "0x186a0"; // 100000
      case "eth_getTransactionCount":
        return "0x7";
      case "eth_getCode":
        return "0x6080";
      case "eth_call": {
        const [tx] = params;
        calls.push({ net: name, to: tx.to, data: tx.data || tx.input });
        return answerCall(tx.to, tx.data || tx.input);
      }
      case "eth_sendRawTransaction": {
        const [raw] = params;
        rawTxs.push(raw);
        const hash = ethers.keccak256(raw);
        receipts.set(hash, {
          transactionHash: hash,
          transactionIndex: "0x0",
          blockHash: BLOCK.hash,
          blockNumber: BLOCK.number,
          from: ethers.Transaction.from(raw).from,
          to: ethers.Transaction.from(raw).to,
          cumulativeGasUsed: "0x5208",
          gasUsed: "0x5208",
          effectiveGasPrice: "0x3b9aca00",
          contractAddress: null,
          logs: [],
          logsBloom: `0x${"00".repeat(256)}`,
          status: "0x1",
          type: "0x2",
        });
        return hash;
      }
      case "eth_getTransactionReceipt":
        return receipts.get(params[0]) || null;
      case "eth_getTransactionByHash":
        return null;
      default:
        throw new Error(`fakeRpc: unhandled method ${method}`);
    }
  }

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch (e) {
        res.writeHead(400).end();
        return;
      }
      const one = (msg) => {
        try {
          return { jsonrpc: "2.0", id: msg.id, result: handle(msg.method, msg.params || []) };
        } catch (err) {
          console.error(err.message);
          return { jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: err.message } };
        }
      };
      const out = Array.isArray(parsed) ? parsed.map(one) : one(parsed);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        calls,
        rawTxs,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// Readable, stable view of a raw transaction for golden files.
function decodeTx(raw) {
  const tx = ethers.Transaction.from(raw);
  return {
    raw,
    type: tx.type,
    chainId: tx.chainId.toString(),
    nonce: tx.nonce,
    from: tx.from,
    to: tx.to,
    data: tx.data,
    value: tx.value.toString(),
    gasLimit: tx.gasLimit.toString(),
    gasPrice: tx.gasPrice === null ? null : tx.gasPrice.toString(),
    maxFeePerGas: tx.maxFeePerGas === null ? null : tx.maxFeePerGas.toString(),
    maxPriorityFeePerGas:
      tx.maxPriorityFeePerGas === null ? null : tx.maxPriorityFeePerGas.toString(),
  };
}

module.exports = { startFakeNode, decodeTx, OFF_OWNER };
