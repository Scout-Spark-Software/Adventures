/** Worker-compatible opaque credential primitives. No secrets are logged or persisted here. */
export type AgentEnvironment = "live" | "test";

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomHex(size: number): string {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

export interface ParsedAgentToken {
  environment: AgentEnvironment;
  publicId: string;
}

export function parseAgentToken(token: string): ParsedAgentToken | null {
  const match = /^asp_(live|test)_([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
  if (!match || match[0] !== token) return null;
  return { environment: match[1] as AgentEnvironment, publicId: match[2] };
}

export function generateAgentToken(environment: AgentEnvironment): string {
  if (environment !== "live" && environment !== "test") {
    throw new Error("Invalid agent token environment");
  }
  return `asp_${environment}_${randomHex(16)}.${randomHex(32)}`;
}

async function importPepper(pepper: string): Promise<CryptoKey> {
  const bytes = new TextEncoder().encode(pepper);
  if (bytes.length < 32) throw new Error("Agent token pepper must contain at least 32 bytes");
  return crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

/** Store only this digest and the public ID. Generate the pepper independently in secret storage. */
export async function digestAgentToken(token: string, pepper: string): Promise<string> {
  if (!parseAgentToken(token)) throw new Error("Invalid agent token");
  const key = await importPepper(pepper);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token));
  return hex(new Uint8Array(digest));
}

export async function verifyAgentTokenDigest(
  token: string,
  storedDigest: string,
  pepper: string,
  environment: AgentEnvironment
): Promise<boolean> {
  if (
    parseAgentToken(token)?.environment !== environment ||
    !/^[a-f0-9]{64}$/.test(storedDigest) ||
    storedDigest.length !== 64
  ) {
    return false;
  }
  const signature = Uint8Array.from(storedDigest.match(/../g)!, (value) => parseInt(value, 16));
  return crypto.subtle.verify(
    "HMAC",
    await importPepper(pepper),
    signature,
    new TextEncoder().encode(token)
  );
}
