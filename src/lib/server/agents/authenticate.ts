import { parseAgentToken, verifyAgentTokenDigest, type AgentEnvironment } from "./credentials";
import { effectiveAgentScopes, type AgentPrincipal } from "./scopes";

/** Only a server-side credential lookup may construct this record. */
export interface AgentCredentialRecord {
  id: string;
  agentId: string;
  publicId: string;
  environment: AgentEnvironment;
  tokenHash: string;
  scopes: readonly unknown[];
  expiresAt: Date;
  revokedAt: Date | null;
  agent: {
    id: string;
    enabled: boolean;
    scopes: readonly unknown[];
  };
}

export interface AgentAuthOptions {
  environment: AgentEnvironment;
  pepper: string;
  findCredential: (publicId: string) => Promise<AgentCredentialRecord | null>;
  now?: Date;
}

/** Call on each agent request; no positive cache and no fallback to human credentials. */
export async function authenticateAgent(
  token: string,
  options: AgentAuthOptions
): Promise<AgentPrincipal | null> {
  const parsed = parseAgentToken(token);
  if (!parsed || parsed.environment !== options.environment) return null;

  const record = await options.findCredential(parsed.publicId);
  const now = options.now ?? new Date();
  if (
    !record ||
    record.publicId !== parsed.publicId ||
    record.environment !== options.environment ||
    record.agentId !== record.agent.id ||
    record.agent.enabled !== true ||
    record.revokedAt !== null ||
    !Number.isFinite(now.getTime()) ||
    !Number.isFinite(record.expiresAt.getTime()) ||
    record.expiresAt.getTime() <= now.getTime()
  ) {
    return null;
  }

  if (!(await verifyAgentTokenDigest(token, record.tokenHash, options.pepper, options.environment))) {
    return null;
  }

  return {
    kind: "agent",
    agentId: record.agentId,
    credentialId: record.id,
    scopes: effectiveAgentScopes(record.agent.scopes, record.scopes),
  };
}
