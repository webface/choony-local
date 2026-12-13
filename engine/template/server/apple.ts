// Fixed by Choony: checks an App Store signed transaction (StoreKit 2's jwsRepresentation) before a
// native app's in-app purchase may run a paid action. Pure WebCrypto, nothing stored.
//
// Apple's rules for a signed transaction (App Store Server API, "JWSTransaction"): the header's x5c
// chain must be [leaf, intermediate, Apple Root CA - G3]; each certificate is signed by the next;
// the root is Apple's (pinned below by its SHA-256 fingerprint, read from
// https://www.apple.com/certificateauthority/AppleRootCA-G3.cer on 2026-12-13); the leaf carries
// the Mac App Store receipt-signing marker 1.2.840.113635.100.6.11.1 and the intermediate the WWDR
// marker 1.2.840.113635.100.6.2.1; every certificate is valid at the transaction's signedDate; and
// the JWS is signed by the leaf's key (ES256).
export const APPLE_ROOT_G3_SHA256 = "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";

export type AppleTransaction = { transactionId: string; originalTransactionId: string; bundleId: string; productId: string; environment: string;
  purchaseDate: number; signedDate: number; quantity: number; revocationDate?: number; type?: string };

type Tlv = { tag: number; start: number; head: number; len: number; end: number };
function tlv(b: Uint8Array, at: number): Tlv {
  const tag = b[at]!; let len = b[at + 1]!, head = 2;
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = (len << 8) | b[at + 2 + i]!; head = 2 + n; }
  return { tag, start: at, head, len, end: at + head + len };
}
const children = (b: Uint8Array, t: Tlv) => { const out: Tlv[] = []; for (let at = t.start + t.head; at < t.end; ) { const c = tlv(b, at); out.push(c); at = c.end; } return out; };
const bytes = (b: Uint8Array, t: Tlv) => b.subarray(t.start, t.end);
const value = (b: Uint8Array, t: Tlv) => b.subarray(t.start + t.head, t.end);
const oidBytes = (oid: string) => { const p = oid.split(".").map(Number), out = [40 * p[0]! + p[1]!]; for (const n of p.slice(2)) { const s: number[] = []; let v = n; do { s.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0); for (let i = 0; i < s.length - 1; i++) s[i]! |= 0x80; out.push(...s); } return new Uint8Array(out); };
const has = (hay: Uint8Array, needle: Uint8Array) => { outer: for (let i = 0; i + needle.length <= hay.length; i++) { for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer; return true; } return false; };
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
// WebCrypto wants a buffer of its own (a view of a larger one is refused by the types).
const own = (b: Uint8Array) => b.slice() as Uint8Array<ArrayBuffer>;
const b64u = (s: string) => b64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

const P256 = oidBytes("1.2.840.10045.3.1.7"), P384 = oidBytes("1.3.132.0.34");
const SHA256 = oidBytes("1.2.840.10045.4.3.2"), SHA384 = oidBytes("1.2.840.10045.4.3.3");

type Cert = { der: Uint8Array; tbs: Uint8Array; algo: Uint8Array; sig: Uint8Array; spki: Uint8Array; notBefore: number; notAfter: number };
function time(b: Uint8Array, t: Tlv): number {
  const s = new TextDecoder().decode(value(b, t));
  const full = t.tag === 0x17 ? (Number(s.slice(0, 2)) < 50 ? "20" : "19") + s : s; // UTCTime has a two-digit year
  return Date.UTC(+full.slice(0, 4), +full.slice(4, 6) - 1, +full.slice(6, 8), +full.slice(8, 10), +full.slice(10, 12), +full.slice(12, 14));
}
function cert(der: Uint8Array): Cert {
  const top = tlv(der, 0), [tbsT, algT, sigT] = children(der, top);
  const tbsParts = children(der, tbsT!), off = tbsParts[0]!.tag === 0xa0 ? 1 : 0;
  const validity = children(der, tbsParts[off + 3]!), spkiT = tbsParts[off + 5]!;
  return { der, tbs: bytes(der, tbsT!), algo: value(der, children(der, algT!)[0]!), sig: value(der, sigT!).subarray(1), spki: bytes(der, spkiT),
    notBefore: time(der, validity[0]!), notAfter: time(der, validity[1]!) };
}
// An X.509 ECDSA signature is DER (r, s); WebCrypto wants r and s side by side, each n bytes.
function rawSig(der: Uint8Array, n: number): Uint8Array {
  const [r, s] = children(der, tlv(der, 0)).map((t) => { let v = value(der, t); while (v.length > n && v[0] === 0) v = v.subarray(1); const o = new Uint8Array(n); o.set(v, n - v.length); return o; });
  const out = new Uint8Array(2 * n); out.set(r!, 0); out.set(s!, n); return out;
}
async function keyOf(spki: Uint8Array) {
  const curve = has(spki, P384) ? "P-384" : has(spki, P256) ? "P-256" : null;
  if (!curve) throw new Error("unsupported key");
  return { key: await crypto.subtle.importKey("spki", own(spki), { name: "ECDSA", namedCurve: curve }, false, ["verify"]), n: curve === "P-384" ? 48 : 32 };
}
async function signedBy(child: Cert, parent: Cert) {
  const hash = same(child.algo, SHA384) ? "SHA-384" : same(child.algo, SHA256) ? "SHA-256" : null;
  if (!hash) return false;
  const { key, n } = await keyOf(parent.spki);
  return crypto.subtle.verify({ name: "ECDSA", hash }, key, own(rawSig(child.sig, n)), own(child.tbs));
}

// The transaction, when every check passes; null otherwise (with the reason in `why`).
export async function verifyAppleTransaction(jws: string, rootSha256 = APPLE_ROOT_G3_SHA256): Promise<{ tx: AppleTransaction | null; why: string }> {
  try {
    const [h, p, s] = String(jws).split(".");
    if (!h || !p || !s) return { tx: null, why: "not a JWS" };
    const header = JSON.parse(new TextDecoder().decode(b64u(h)));
    if (header.alg !== "ES256" || !Array.isArray(header.x5c) || header.x5c.length !== 3) return { tx: null, why: "header" };
    const [leaf, mid, root] = header.x5c.map((c: string) => cert(b64(c)));
    if (hex(await crypto.subtle.digest("SHA-256", own(root.der))) !== rootSha256.toLowerCase()) return { tx: null, why: "root is not Apple's" };
    if (!has(leaf.tbs, oidBytes("1.2.840.113635.100.6.11.1"))) return { tx: null, why: "leaf marker" };
    if (!has(mid.tbs, oidBytes("1.2.840.113635.100.6.2.1"))) return { tx: null, why: "intermediate marker" };
    if (!(await signedBy(leaf, mid)) || !(await signedBy(mid, root)) || !(await signedBy(root, root))) return { tx: null, why: "chain" };
    const { key } = await keyOf(leaf.spki);
    if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, own(b64u(s)), new TextEncoder().encode(`${h}.${p}`)))) return { tx: null, why: "signature" };
    const tx = JSON.parse(new TextDecoder().decode(b64u(p))) as AppleTransaction;
    const at = Number(tx.signedDate);
    if (![leaf, mid, root].every((c) => at >= c.notBefore && at <= c.notAfter)) return { tx: null, why: "expired certificate" };
    if (tx.revocationDate) return { tx: null, why: "revoked" };
    return { tx, why: "" };
  } catch (e) { return { tx: null, why: "unreadable: " + String((e as Error)?.message ?? e) }; }
}
