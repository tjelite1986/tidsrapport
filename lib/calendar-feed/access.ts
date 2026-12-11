// Who may use calendar links (Calendar Connect 2.2, link block before stage 2).
//
// CALENDAR_LINK_USER_IDS decides it. The check is FAIL-CLOSED: anything that is not a
// well-formed value grants nobody.
//
//   unset / empty / only whitespace   -> nobody
//   "12"  or  "12, 15,40"             -> exactly those user ids (whitespace around ids is trimmed)
//   "*"                               -> every user (the documented switch for opening the feature)
//   anything else                     -> nobody, and the whole value is ignored: one malformed
//                                        token ("12,abc", "12,,15", "0", "-3", "1.5", "12,*")
//                                        invalidates the list instead of silently dropping it.
//
// The settings API refuses to create or regenerate a link for a user who is not allowed (403,
// before any database write) but always lets them revoke one. The feed handler answers an
// allowed key of a user who is not allowed with the same 404 as an unknown key, before the
// ETag/304 path, so removing an id from the list cuts off existing links at once.

export const LINK_USER_IDS_ENV = "CALENDAR_LINK_USER_IDS";
export const ALL_USERS_VALUE = "*";

export type LinkAccess =
  | { kind: "none"; reason: "unset" | "invalid" }
  | { kind: "all" }
  | { kind: "list"; ids: ReadonlySet<number> };

export const LINK_ACCESS_NONE: LinkAccess = { kind: "none", reason: "unset" };
export const LINK_ACCESS_ALL: LinkAccess = { kind: "all" };

const POSITIVE_INT = /^[1-9][0-9]*$/;

export function parseLinkAccess(raw: string | undefined | null): LinkAccess {
  if (raw === undefined || raw === null) return LINK_ACCESS_NONE;
  const value = raw.trim();
  if (value === "") return LINK_ACCESS_NONE;
  if (value === ALL_USERS_VALUE) return LINK_ACCESS_ALL;
  const ids = new Set<number>();
  for (const token of value.split(",")) {
    const t = token.trim();
    if (!POSITIVE_INT.test(t)) return { kind: "none", reason: "invalid" };
    const id = Number(t);
    if (!Number.isSafeInteger(id)) return { kind: "none", reason: "invalid" };
    ids.add(id);
  }
  return { kind: "list", ids };
}

export function linksAllowedFor(access: LinkAccess, userId: number): boolean {
  if (access.kind === "all") return true;
  if (access.kind === "list") return access.ids.has(userId);
  return false;
}

let warnedFor: string | null = null;

/**
 * Reads the policy from the environment on every call (cheap; keeps tests and the server in step).
 * An invalid value is reported once per distinct value, without echoing it.
 */
export function linkAccessFromEnv(
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = (m) => console.error(m),
): LinkAccess {
  const raw = env[LINK_USER_IDS_ENV];
  const access = parseLinkAccess(raw);
  if (
    access.kind === "none" &&
    access.reason === "invalid" &&
    warnedFor !== raw
  ) {
    warnedFor = raw ?? null;
    warn(
      `${LINK_USER_IDS_ENV} is malformed; calendar links are disabled for every user`,
    );
  }
  return access;
}
