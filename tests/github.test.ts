import { describe, expect, it } from "vitest";
import { branchNameFor, parseGithubConfig, publishIssueOperation } from "../src/github.ts";
import { formatIssueBody } from "../src/report.ts";
import type { Report } from "../src/types.ts";

const report: Report = {
  incidentKey: "key123",
  title: "Search bug",
  facts: [{ claim: "Search uses query", refs: ["event:e1", "source:src/search.ts:1-2:abcdef012345"] }],
  hypotheses: [],
  questions: [],
  action: "Fix public/api.js",
  decision: "repair",
};

const evidence = [
  { id: "event:e1", kind: "event", value: { event_id: "e1" } },
  { id: "source:src/search.ts:1-2:abcdef012345", kind: "source", value: { path: "src/search.ts" } },
];

describe("github target parsing", () => {
  it("denies the protected template and malformed repositories", () => {
    expect(parseGithubConfig({ repository: "hexlet-components/incident-lab" })).toEqual({
      ok: false,
      error: "GITHUB_TARGET_DENIED",
    });
    expect(parseGithubConfig({ repository: "Hexlet-Components/Incident-Lab" })).toEqual({
      ok: false,
      error: "GITHUB_TARGET_DENIED",
    });
    expect(parseGithubConfig({ repository: "bad name" })).toEqual({
      ok: false,
      error: "GITHUB_TARGET_DENIED",
    });
    expect(parseGithubConfig({ repository: "only-owner" })).toEqual({
      ok: false,
      error: "GITHUB_TARGET_DENIED",
    });
    expect(parseGithubConfig(null)).toEqual({ ok: false, error: "GITHUB_TARGET_DENIED" });
  });

  it("applies defaults and strips trailing apiBase slash", () => {
    const parsed = parseGithubConfig({
      repository: "owner/repo",
      apiBase: "http://127.0.0.1:1234/",
      ciTimeoutMs: 0,
    });
    expect(parsed).toEqual({
      ok: true,
      config: {
        repository: "owner/repo",
        owner: "owner",
        name: "repo",
        base: "main",
        apiBase: "http://127.0.0.1:1234",
        ciTimeoutMs: 0,
      },
    });
  });
});

describe("publish_issue validation", () => {
  it("rejects reports without source, event evidence or valid fields before any network call", async () => {
    await expect(
      publishIssueOperation({
        report: { ...report, facts: [{ claim: "x", refs: ["event:e1"] }] },
        evidence: [evidence[0]],
        incidentKey: "key123",
        github: { repository: "owner/repo" },
      }),
    ).rejects.toMatchObject({ code: "SOURCE_EVIDENCE_REQUIRED" });

    await expect(
      publishIssueOperation({
        report: { ...report, facts: [{ claim: "x", refs: ["source:src/search.ts:1-2:abcdef012345"] }] },
        evidence,
        incidentKey: "key123",
        github: { repository: "owner/repo" },
      }),
    ).rejects.toMatchObject({ code: "EVENT_EVIDENCE_REQUIRED" });

    await expect(
      publishIssueOperation({
        report: { ...report, facts: [{ claim: "x", refs: ["event:missing"] }] },
        evidence,
        incidentKey: "key123",
        github: { repository: "owner/repo" },
      }),
    ).rejects.toMatchObject({ code: "UNKNOWN_EVIDENCE" });

    await expect(
      publishIssueOperation({
        report: { ...report, title: "" },
        evidence,
        incidentKey: "key123",
        github: { repository: "owner/repo" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_REPORT" });

    await expect(
      publishIssueOperation({
        report,
        evidence,
        incidentKey: "key123",
        github: { repository: "hexlet-components/incident-lab" },
      }),
    ).rejects.toMatchObject({ code: "GITHUB_TARGET_DENIED" });

    await expect(
      publishIssueOperation({
        report,
        evidence,
        incidentKey: "key123",
        github: { repository: "not-a-repo" },
      }),
    ).rejects.toMatchObject({ code: "GITHUB_TARGET_DENIED" });
  });

  it("formats the issue body with incident key and evidence references", () => {
    const body = formatIssueBody(report, "e1");
    expect(body).toContain("Incident key: key123");
    expect(body).toContain("Событие: e1");
    expect(body).toContain("event:e1");
    expect(body).toContain("source:src/search.ts:1-2:abcdef012345");
    expect(branchNameFor("key123")).toBe("fix/incident-key123");
  });
});
