// A fake Apple for the Sign in with Apple functions: a real P-256 key in .p8 form (made fresh for the tests) and
// id_tokens shaped like Apple's.

/** A new .p8 private key, as Apple's download has it, and its public half to check signatures. */
export async function appleKey(): Promise<{ pem: string; publicKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const b64 = Buffer.from(der).toString('base64');
  const lines = b64.match(/.{1,64}/g)!.join('\n');
  return { pem: `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`, publicKey: pair.publicKey };
}

const b64url = (s: string) => Buffer.from(s).toString('base64url');

/** An unsigned id_token for an Apple ID (the functions only read it from Apple's own answer). */
export function idToken(sub: string): string {
  return `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify({ iss: 'https://appleid.apple.com', aud: 'com.sadbarz.app', sub }))}.sig`;
}

/** The header, payload and whether the signature checks out with the key, for a client secret the function sent. */
export async function readSecret(jwt: string, publicKey: CryptoKey) {
  const [h, p, s] = jwt.split('.');
  const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`));
  return { header: JSON.parse(Buffer.from(h, 'base64url').toString()), payload: JSON.parse(Buffer.from(p, 'base64url').toString()), valid };
}
