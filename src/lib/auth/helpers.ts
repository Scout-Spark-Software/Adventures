import { VALID_STATUSES, type Status } from "$lib/db/schemas";

/**
 * Check if the user has admin privileges.
 */
export function isPrivilegedUser(user: App.Locals["user"]): boolean {
  return user?.role === "admin";
}

/**
 * Approved content is public; anything else is visible only to admins and its submitter.
 */
export function canViewEntity(
  user: App.Locals["user"],
  entity: { status: string; createdBy: string | null }
): boolean {
  if (entity.status === "approved" || isPrivilegedUser(user)) return true;
  return !!user && user.id === entity.createdBy;
}

/**
 * Type guard that validates a status string against the allowed enum values.
 */
function isValidStatus(value: string): value is Status {
  return (VALID_STATUSES as readonly string[]).includes(value);
}

/**
 * Parse and validate a status query param. Returns the validated status,
 * coercing to "approved" for non-privileged users requesting restricted
 * statuses, and ignoring unrecognized values.
 */
export function parseStatusParam(status: string | null, privileged: boolean): Status | null {
  if (!status) return null;

  if (!isValidStatus(status)) {
    return null;
  }

  // Non-privileged users can only view approved content
  if (!privileged && status !== "approved") {
    return "approved";
  }

  return status;
}
