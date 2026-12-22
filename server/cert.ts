// Makes the certificate that phones recognise this computer by. Node can sign one but has no function to build it.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from "node:crypto";

const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts), n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const seq = (...p: Buffer[]) => der(0x30, ...p);
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const ecdsaSha256 = seq(oid("2a8648ce3d040302"));

/** A self-signed P-256 certificate. Phones compare its fingerprint, so its name and dates carry no meaning. */
export function makeCert() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const name = seq(der(0x31, seq(oid("550403"), der(0x0c, Buffer.from("LocAI")))));
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40;
  const body = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ecdsaSha256, name,
    seq(der(0x17, Buffer.from("200101000000Z")), der(0x17, Buffer.from("491231235959Z"))), name,
    createPublicKey(privateKey).export({ type: "spki", format: "der" }),
  );
  const cert = seq(body, ecdsaSha256, der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }) as string, cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n` };
}
export const fingerprint = (raw: Buffer) => createHash("sha256").update(raw).digest("base64url");
export const pemPrint = (pem: string) => fingerprint(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64"));
/** Whether a saved pair still works, including one that was cut short. */
export const readable = (key: string, cert: string) => { try { return new X509Certificate(cert).checkPrivateKey(createPrivateKey(key)); } catch { return false; } };
