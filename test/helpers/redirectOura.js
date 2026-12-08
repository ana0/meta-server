// Preloaded into the API child process (node -r). The Oura URLs are hardcoded
// in src/services/oura.js, so requests to *.ouraring.com are sent to the fake
// Oura server at TEST_OURA_URL instead. Nothing else is touched.

const target = process.env.TEST_OURA_URL;

if (target && typeof global.fetch === "function") {
  const realFetch = global.fetch;
  global.fetch = (input, init) => {
    const raw = typeof input === "string" || input instanceof URL ? input : input.url;
    const url = new URL(raw);
    if (url.hostname === "ouraring.com" || url.hostname.endsWith(".ouraring.com")) {
      const t = new URL(target);
      url.protocol = t.protocol;
      url.host = t.host;
      return realFetch(url, init);
    }
    return realFetch(input, init);
  };
}
