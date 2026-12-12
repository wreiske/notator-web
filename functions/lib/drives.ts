import type { Env, UserRecord } from "./types";

export type MemberRole = "viewer" | "editor";
export type DriveRole = "owner" | MemberRole;

/** Always use the user resolved by auth middleware. The invitation URL contains
 * the owner ID for navigation only and cannot confer any permissions. */
export async function driveRole(
  env: Env,
  ownerId: string,
  user: UserRecord,
): Promise<DriveRole | null> {
  if (ownerId === user.id) return "owner";
  if (!user.email) return null;
  return env.DB.prepare(
    "SELECT role FROM drive_members WHERE owner_id = ? AND email = ?",
  )
    .bind(ownerId, user.email.trim().toLowerCase())
    .first<MemberRole>("role");
}
