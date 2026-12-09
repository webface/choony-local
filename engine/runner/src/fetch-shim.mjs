// Loaded with --import before Alchemy in the deploy sandbox. Every Cloudflare API call goes to
// the broker instead, which adds the real token. This process only ever holds a placeholder.
const BROKER = process.env.PROOFBOX_BROKER;
const KEY = process.env.PROOFBOX_BROKER_KEY;
const CF = "https://api.cloudflare.com/client/v4";
if (BROKER && KEY) {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const req = input instanceof Request ? input : null;
    const url = String(req ? req.url : input);
    if (!url.startsWith(CF)) return real(input, init);
    const to = BROKER + url.slice(CF.length - "/client/v4".length);
    const headers = new Headers(req ? req.headers : init?.headers);
    headers.delete("authorization");
    headers.set("x-proofbox-broker", KEY);
    if (req) return real(new Request(to, { method: req.method, headers, body: req.body, duplex: "half", redirect: req.redirect, signal: req.signal }));
    return real(to, { ...init, headers, ...(init?.body ? { duplex: "half" } : {}) });
  };
}
