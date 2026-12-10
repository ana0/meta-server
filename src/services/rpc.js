// A minimal JSON-RPC client that behaves like web3.js 1.x's HttpProvider and
// RequestManager: one POST per request, the same payload shape, and the same
// error messages (some of which reach API responses via err.message).

let messageId = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);

function nextId() {
  if (messageId === Number.MAX_SAFE_INTEGER) {
    messageId = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  } else {
    messageId += 1;
  }
  return messageId;
}

function isValidResponse(message) {
  return (
    !!message &&
    !message.error &&
    message.jsonrpc === "2.0" &&
    (typeof message.id === "number" || typeof message.id === "string") &&
    message.result !== undefined
  );
}

function errorResponse(result) {
  const message =
    !!result && !!result.error && !!result.error.message
      ? result.error.message
      : JSON.stringify(result);
  const err = new Error(`Returned error: ${message}`);
  err.data = !!result.error && !!result.error.data ? result.error.data : null;
  return err;
}

function invalidResponse(result) {
  const message =
    !!result && !!result.error && !!result.error.message
      ? result.error.message
      : `Invalid JSON RPC response: ${JSON.stringify(result)}`;
  return new Error(message);
}

export function createRpc(host) {
  async function request(method, params) {
    const payload = {
      jsonrpc: "2.0",
      id: nextId(),
      method,
      params: params || [],
    };
    let response;
    try {
      response = await fetch(host, {
        method: "POST",
        body: JSON.stringify(payload),
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
      });
    } catch (error) {
      const err = new Error(
        `CONNECTION ERROR: Couldn't connect to node ${host}.`
      );
      if (error) {
        err.code = error.code;
        err.reason = error.reason;
      }
      throw err;
    }
    let result;
    try {
      result = await response.json();
    } catch (e) {
      // web3 then tries response.text() on the already-consumed body, which
      // fails, so it always reports an empty response.
      throw invalidResponse("");
    }
    if (result && result.id && payload.id !== result.id) {
      throw new Error(
        `Wrong response id ${result.id} (expected: ${
          payload.id
        }) in ${JSON.stringify(payload)}`
      );
    }
    if (result && result.error) {
      throw errorResponse(result);
    }
    if (!isValidResponse(result)) {
      throw invalidResponse(result);
    }
    return result.result;
  }

  return { host, request };
}
