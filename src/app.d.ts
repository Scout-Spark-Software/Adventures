// See https://kit.svelte.dev/docs/types#app

// for information about these types
declare global {
  namespace App {
    interface Locals {
      /** Set only by future machine-auth endpoints; never a human WorkOS session. */
      agent?: import("$lib/server/agents/scopes").AgentPrincipal | null;
      user: {
        id: string;
        email: string;
        name?: string;
        role: "admin" | "member";
      } | null;
      userId: string | null;
    }
    interface PageData {
      user?: {
        id: string;
        email: string;
        name?: string;
        role: "admin" | "member";
      } | null;
    }
    interface Platform {
      env: Env;
    }
    // interface Error {}
  }
}

export {};

