/** Machine permissions are deliberately disjoint from human roles. */
export const AGENT_SCOPES = [
  "listings:read",
  "listings:read_pending",
  "listings:submit",
  "alterations:submit",
  "photos:submit",
  "reference_data:read",
  "submissions:read",
] as const;

export type AgentScope = (typeof AGENT_SCOPES)[number];

export interface AgentPrincipal {
  kind: "agent";
  agentId: string;
  credentialId: string;
  scopes: readonly AgentScope[];
}

export function isAgentScope(value: unknown): value is AgentScope {
  return typeof value === "string" && (AGENT_SCOPES as readonly string[]).includes(value);
}

/** Unknown scopes, wildcard grants and administrative roles never confer privileges. */
export function effectiveAgentScopes(
  accountScopes: readonly unknown[],
  credentialScopes: readonly unknown[]
): AgentScope[] {
  return AGENT_SCOPES.filter(
    (scope) => accountScopes.includes(scope) && credentialScopes.includes(scope)
  );
}

export function hasAgentScope(principal: AgentPrincipal, scope: AgentScope): boolean {
  return principal.kind === "agent" && isAgentScope(scope) && principal.scopes.includes(scope);
}
