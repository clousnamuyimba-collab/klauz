// Signing with the host's key, so guests can check that something (like a booking
// page) really comes from that host and hasn't been changed.
//
// A host's public ID (userId) is a fingerprint of their public key, made the same
// way Trystero makes it, so a signature can be tied to the ID in a meeting link.

import type { UserIdentity } from "trystero";

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const enc = new TextEncoder();

export const toB64u = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
export const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function base62(bytes: Uint8Array, length: number) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  n %= 62n ** BigInt(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out = B62[Number(n % 62n)] + out;
    n /= 62n;
  }
  return out;
}

/** The public ID that belongs to a public key ("x.y" in base64url). */
export async function userIdFromPub(compactPub: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`trystero:uid:v1:${compactPub}`)));
  return base62(digest, 22);
}

export const compactPubOf = (id: UserIdentity) => `${id.signPubJwk.x}.${id.signPubJwk.y}`;

export async function signText(id: UserIdentity, text: string): Promise<string> {
  return toB64u(await id.sign(enc.encode(`klauzmeet-sign:v1:${text}`)));
}

/** True only if `sig` is a valid signature of `text` by the key whose ID is `userId`. */
export async function verifyText(userId: string, compactPub: string, text: string, sig: string): Promise<boolean> {
  try {
    if ((await userIdFromPub(compactPub)) !== userId) return false;
    const [x, y] = compactPub.split(".");
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64u(sig) as BufferSource, enc.encode(`klauzmeet-sign:v1:${text}`));
  } catch {
    return false;
  }
}
