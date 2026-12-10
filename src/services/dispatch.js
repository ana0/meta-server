import { Transaction, SigningKey, getAddress } from "ethers";

import { polygonRpc } from "../services/web3";
import {
  privateKeyToAccount,
  inputAddressFormatter,
} from "../services/web3compat";

// What web3.js 1.x did for estimateGas -> getTransactionCount ->
// accounts.signTransaction -> sendSignedTransaction, without web3:
// a legacy (type 0) EIP-155 transaction priced from eth_gasPrice, then wait
// for the receipt.

const hexToNumber = (value) => Number(BigInt(value));

// web3's outputTransactionReceiptFormatter (a reverted receipt ends up in
// the job's error message). Logs are left as they are: reverted transactions
// have none, and the resolved receipt is not used.
function formatReceipt(receipt) {
  if (typeof receipt !== "object") {
    throw new Error(`Received receipt is invalid: ${receipt}`);
  }
  const out = { ...receipt };
  if (out.blockNumber !== null) out.blockNumber = hexToNumber(out.blockNumber);
  if (out.transactionIndex !== null)
    out.transactionIndex = hexToNumber(out.transactionIndex);
  out.cumulativeGasUsed = hexToNumber(out.cumulativeGasUsed);
  out.gasUsed = hexToNumber(out.gasUsed);
  if (out.effectiveGasPrice)
    out.effectiveGasPrice = hexToNumber(out.effectiveGasPrice);
  if (typeof out.contractAddress === "string")
    out.contractAddress = getAddress(out.contractAddress.toLowerCase());
  if (typeof out.status !== "undefined" && out.status !== null)
    out.status = Boolean(parseInt(out.status, 16));
  return out;
}

const POLL_INTERVAL_MS = 1000;
const POLLING_TIMEOUT_S = 750; // web3's transactionPollingTimeout

function waitForReceipt(rpc, hash) {
  return new Promise((resolve, reject) => {
    let polls = 0;
    let timer = null;
    const done = (fn, value) => {
      if (timer) clearInterval(timer);
      fn(value);
    };
    const check = async (isPolling) => {
      let receipt;
      try {
        receipt = await rpc.request("eth_getTransactionReceipt", [hash]);
      } catch (e) {
        done(
          reject,
          new Error(
            `Failed to check for transaction receipt:\n${JSON.stringify(
              e.message
            )}`
          )
        );
        return;
      }
      if (receipt) {
        try {
          receipt = formatReceipt(receipt);
        } catch (e) {
          done(reject, e);
          return;
        }
        if (receipt.status === true || typeof receipt.status === "undefined") {
          done(resolve, receipt);
        } else {
          done(
            reject,
            new Error(
              `Transaction has been reverted by the EVM:\n${JSON.stringify(
                receipt,
                null,
                2
              )}`
            )
          );
        }
        return;
      }
      if (isPolling) {
        polls += 1;
        if (polls - 1 >= POLLING_TIMEOUT_S) {
          done(
            reject,
            new Error(
              `Transaction was not mined within ${POLLING_TIMEOUT_S} seconds, please make sure your transaction was properly sent. Be aware that it might still be mined!`
            )
          );
        }
      } else if (!timer) {
        timer = setInterval(() => check(true), POLL_INTERVAL_MS);
      }
    };
    check(false);
  });
}

export default async function dispatch(contract, methodName, args, key) {
  const rpc = polygonRpc;
  const keyObject = privateKeyToAccount(`0x${key}`);

  const data = contract.methods[methodName](...args).encodeABI();

  const from = keyObject.address;
  const to = contract.options.address;

  const gas = hexToNumber(
    await rpc.request("eth_estimateGas", [
      {
        to: inputAddressFormatter(to),
        data,
        from: inputAddressFormatter(from),
      },
    ])
  );
  const txNonce = hexToNumber(
    await rpc.request("eth_getTransactionCount", [
      inputAddressFormatter(from),
      "latest",
    ])
  );

  // signTransaction fetches chainId and, as no gasPrice or EIP-1559 fields
  // are given, the latest block and eth_gasPrice. With no type requested it
  // signs a legacy transaction, even on EIP-1559 chains. (Without signing
  // options it takes networkId as 1 rather than asking for net_version.)
  const networkId = 1;
  const [chainId, [, gasPrice]] = await Promise.all([
    rpc.request("eth_chainId", []).then(hexToNumber),
    Promise.all([
      rpc.request("eth_getBlockByNumber", ["latest", false]),
      rpc.request("eth_gasPrice", []),
    ]),
  ]);
  if (
    chainId === undefined ||
    chainId === null ||
    gasPrice === undefined ||
    gasPrice === null
  ) {
    throw new Error(
      `One of the values "chainId", "networkId", "gasPrice", or "nonce" couldn't be fetched: ${JSON.stringify(
        [chainId, txNonce, networkId, { gasPrice }]
      )}`
    );
  }
  const tx = Transaction.from({
    type: 0,
    chainId,
    nonce: txNonce,
    gasPrice: BigInt(gasPrice),
    gasLimit: gas,
    to,
    value: 0,
    data,
  });
  tx.signature = new SigningKey(keyObject.privateKey).sign(tx.unsignedHash);

  const hash = await rpc.request("eth_sendRawTransaction", [tx.serialized]);
  return waitForReceipt(rpc, hash);
}
