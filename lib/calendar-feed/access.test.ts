import { describe, expect, it } from "vitest";
import {
  linkAccessFromEnv,
  linksAllowedFor,
  parseLinkAccess,
  type LinkAccess,
} from "./access";

// Order 16b: CALENDAR_LINK_USER_IDS is fail-closed. Missing, empty or invalid configuration
// grants nobody; one malformed token invalidates the whole value.

function allowed(access: LinkAccess, ids: number[]): number[] {
  return ids.filter((id) => linksAllowedFor(access, id));
}

describe("parseLinkAccess", () => {
  it("grants nobody when unset, empty or only whitespace", () => {
    for (const raw of [undefined, null, "", "   ", "\t\n"]) {
      const a = parseLinkAccess(raw);
      expect(a.kind).toBe("none");
      expect(allowed(a, [1, 2, 3])).toEqual([]);
    }
  });

  it("accepts one id and several ids, trimming whitespace around each", () => {
    expect(allowed(parseLinkAccess("7"), [1, 7, 8])).toEqual([7]);
    expect(allowed(parseLinkAccess("3,7,12"), [1, 3, 7, 12, 13])).toEqual([
      3, 7, 12,
    ]);
    expect(allowed(parseLinkAccess("  3 ,\t7 ,12  "), [3, 7, 12, 4])).toEqual([
      3, 7, 12,
    ]);
    expect(allowed(parseLinkAccess("7,7"), [7])).toEqual([7]);
  });

  it("treats any malformed token as an invalid value that grants nobody", () => {
    const bad = [
      "abc",
      "3,abc",
      "3,,7",
      "3,7,",
      ",3",
      "0",
      "3,0",
      "-3",
      "+3",
      "1.5",
      "1e3",
      "0x10",
      "03",
      "3 7",
      "3;7",
      "12,*",
      "**",
      "* ,3",
      "99999999999999999999",
      "Infinity",
      "NaN",
    ];
    for (const raw of bad) {
      const a = parseLinkAccess(raw);
      expect(a, raw).toEqual({ kind: "none", reason: "invalid" });
      expect(allowed(a, [3, 7, 12, 16, 1000]), raw).toEqual([]);
    }
  });

  it('"*" (alone, whitespace trimmed) is the documented switch for every user', () => {
    expect(parseLinkAccess("*")).toEqual({ kind: "all" });
    expect(parseLinkAccess(" * ")).toEqual({ kind: "all" });
    expect(allowed(parseLinkAccess("*"), [1, 2, 500])).toEqual([1, 2, 500]);
  });
});

describe("linkAccessFromEnv", () => {
  it("reads CALENDAR_LINK_USER_IDS and warns once per malformed value without echoing it", () => {
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    expect(linkAccessFromEnv({}, warn).kind).toBe("none");
    expect(
      allowed(linkAccessFromEnv({ CALENDAR_LINK_USER_IDS: "4" }, warn), [4, 5]),
    ).toEqual([4]);
    expect(
      linkAccessFromEnv({ CALENDAR_LINK_USER_IDS: "4,secretish" }, warn).kind,
    ).toBe("none");
    expect(
      linkAccessFromEnv({ CALENDAR_LINK_USER_IDS: "4,secretish" }, warn).kind,
    ).toBe("none");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("CALENDAR_LINK_USER_IDS");
    expect(warnings[0]).not.toContain("secretish");
    expect(warnings).toEqual(warnings.filter((w) => !w.includes("4,")));
  });
});
