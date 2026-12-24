import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "@/lib/product-docs/pin-cli";
import { GitHubProduct, GitHubSite, type GitHubCli } from "@/lib/product-docs/pin-github";
import {
  parseNotice,
  PinError,
  pinRelease,
  updatePinFile,
  type OpenPinPullRequest,
  type PinChange,
  type ProductRepository,
  type SiteRepository,
} from "@/lib/product-docs/pin-release";
import { git } from "./fixture";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const BASE = "f".repeat(40);

const pinFile = (gadgets: object) =>
  `${JSON.stringify(
    {
      products: [
        { repository: "knotum/gadgets", ...gadgets },
        { repository: "knotum/widgets", commit: C, version: "2.0.0" },
      ],
    },
    null,
    2,
  )}\n`;

/** GitHub as the pin workflow sees it, in memory. */
function github(options: {
  pins?: string;
  /** Tags of knotum/gadgets and the commits they point at. */
  tags?: Record<string, string>;
  offDefaultBranch?: string[];
  open?: OpenPinPullRequest;
}) {
  const asked: string[] = [];
  const published: PinChange[] = [];
  const product: ProductRepository = {
    releaseCommit: async (repository, version) => {
      asked.push(`tag ${repository} v${version}`);
      return options.tags?.[`v${version}`];
    },
    onDefaultBranch: async (repository, commit) => {
      asked.push(`branch ${repository} ${commit}`);
      return !options.offDefaultBranch?.includes(commit);
    },
  };
  const site: SiteRepository = {
    base: async () => ({ commit: BASE, pins: options.pins ?? pinFile({ commit: A, version: "0.1.0" }) }),
    openPullRequest: async (branch) => {
      asked.push(`pull request ${branch}`);
      return options.open;
    },
    publish: async (change) => {
      published.push(change);
      return "https://github.com/knotum/docs/pull/7";
    },
  };
  return { ports: { product, site }, asked, published };
}

const release = (version: string, commit: string) => ({ repository: "knotum/gadgets", version, commit });

describe("parseNotice", () => {
  it("accepts a repository, a version and a full commit", () => {
    expect(parseNotice(release("0.2.0", B))).toEqual(release("0.2.0", B));
  });

  it.each([
    [{ version: "0.2.0", commit: B }, "GitHub owner/name"],
    [{ repository: 7, version: "0.2.0", commit: B }, "GitHub owner/name"],
    [{ repository: "gadgets", version: "0.2.0", commit: B }, "GitHub owner/name"],
    [{ repository: "knotum/gadgets ##[error]x", version: "0.2.0", commit: B }, "GitHub owner/name"],
    [{ repository: "knotum/[a](https://example.com)", version: "0.2.0", commit: B }, "GitHub owner/name"],
    [{ repository: `knotum/${"a".repeat(100)}`, version: "0.2.0", commit: B }, "GitHub owner/name"],
    [{ repository: "knotum/gadgets", version: `1.0.0-${"a".repeat(100)}`, commit: B }, "semantic version"],
    [{ repository: "knotum/gadgets", version: "v0.2.0", commit: B }, 'without a leading "v"'],
    [{ repository: "knotum/gadgets", version: "0.2", commit: B }, "semantic version"],
    [{ repository: "knotum/gadgets", version: 2, commit: B }, "semantic version"],
    [{ repository: "knotum/gadgets", version: "0.2.0", commit: "main" }, "full commit SHA"],
    [{ repository: "knotum/gadgets", version: "0.2.0", commit: B.slice(1) }, "full commit SHA"],
    [{ repository: "knotum/gadgets", version: "0.2.0", commit: B.toUpperCase() }, "full commit SHA"],
    [{ repository: "knotum/gadgets", version: "0.2.0" }, "full commit SHA"],
  ])("refuses %j", (input, reason) => {
    expect(() => parseNotice(input)).toThrow(PinError);
    expect(() => parseNotice(input)).toThrow(reason);
  });
});

describe("updatePinFile", () => {
  it("changes only the pin of the product", () => {
    const before = pinFile({ commit: A, version: "0.1.0" });
    const after = updatePinFile(before, release("0.2.0", B));

    expect(after).toBe(pinFile({ commit: B, version: "0.2.0" }));
    expect(after.split("\n").filter((line, index) => line !== before.split("\n")[index])).toEqual([
      `      "commit": "${B}",`,
      '      "version": "0.2.0"',
    ]);
  });

  it("adds the version to a pin that had none", () => {
    expect(updatePinFile(pinFile({ commit: A }), release("0.1.0", A))).toBe(
      pinFile({ commit: A, version: "0.1.0" }),
    );
  });
});

describe("pinRelease", () => {
  it("opens one pull request for a newer verified release", async () => {
    const { ports, published, asked } = github({ tags: { "v0.2.0": B } });

    const outcome = await pinRelease(release("0.2.0", B), ports);

    expect(outcome).toMatchObject({ changed: true, url: "https://github.com/knotum/docs/pull/7" });
    expect(published).toEqual([
      {
        branch: "pin-gadgets",
        base: BASE,
        pins: pinFile({ commit: B, version: "0.2.0" }),
        title: "chore: pin gadgets 0.2.0",
        body: expect.stringContaining("https://github.com/knotum/gadgets/releases/tag/v0.2.0"),
      },
    ]);
    expect(published[0]!.body).toContain(`https://github.com/knotum/gadgets/compare/${A}...${B}`);
    expect(published[0]!.body).toContain("`Review: evidence`");
    expect(asked).toEqual([
      "tag knotum/gadgets v0.2.0",
      `branch knotum/gadgets ${B}`,
      "pull request pin-gadgets",
    ]);
  });

  it("accepts any verified release when no version is pinned", async () => {
    const { ports, published } = github({ pins: pinFile({ commit: A }), tags: { "v0.0.1": A } });

    const outcome = await pinRelease(release("0.0.1", A), ports);

    expect(outcome.changed).toBe(true);
    expect(published[0]!.pins).toBe(pinFile({ commit: A, version: "0.0.1" }));
    expect(published[0]!.body).toContain("which had no released version");
  });

  it("changes nothing for the pinned release", async () => {
    const { ports, published } = github({ tags: { "v0.1.0": A } });

    expect(await pinRelease(release("0.1.0", A), ports)).toEqual({
      changed: false,
      reason: "Version 0.1.0 of knotum/gadgets is pinned already.",
    });
    expect(published).toEqual([]);
  });

  it("changes nothing for an older release", async () => {
    const { ports, published } = github({ tags: { "v0.0.9": B } });

    expect(await pinRelease(release("0.0.9", B), ports)).toEqual({
      changed: false,
      reason: "Version 0.0.9 of knotum/gadgets is older than the pinned version 0.1.0.",
    });
    expect(published).toEqual([]);
  });

  it("orders versions as semantic versions", async () => {
    const { ports, published } = github({
      pins: pinFile({ commit: A, version: "0.9.0" }),
      tags: { "v0.10.0": B, "v0.10.0-rc.1": C },
    });

    expect((await pinRelease(release("0.10.0", B), ports)).changed).toBe(true);
    expect(published).toHaveLength(1);
  });

  it("fails when the pinned version arrives with another commit", async () => {
    const { ports, published } = github({ tags: { "v0.1.0": B } });

    await expect(pinRelease(release("0.1.0", B), ports)).rejects.toThrow("A release tag has moved.");
    expect(published).toEqual([]);
  });

  it("fails for a product that the pin file does not list, without asking GitHub", async () => {
    const { ports, asked, published } = github({});

    await expect(
      pinRelease({ repository: "knotum/unknown", version: "1.0.0", commit: B }, ports),
    ).rejects.toThrow("knotum/unknown is not a product in product-docs.json.");
    await expect(
      pinRelease({ repository: "KNOTUM/gadgets", version: "1.0.0", commit: B }, ports),
    ).rejects.toThrow("KNOTUM/gadgets is not a product");
    expect(asked).toEqual([]);
    expect(published).toEqual([]);
  });

  it("fails for a tag that the product repository does not have", async () => {
    const { ports, published } = github({ tags: {} });

    await expect(pinRelease(release("0.2.0", B), ports)).rejects.toThrow(
      "knotum/gadgets has no tag v0.2.0.",
    );
    expect(published).toEqual([]);
  });

  it("fails for a tag that does not point at the given commit, also for an old version", async () => {
    const { ports, published } = github({ tags: { "v0.2.0": C, "v0.0.1": C } });

    await expect(pinRelease(release("0.2.0", B), ports)).rejects.toThrow(
      `The tag v0.2.0 of knotum/gadgets points at ${C}, not at ${B}.`,
    );
    await expect(pinRelease(release("0.0.1", B), ports)).rejects.toThrow(PinError);
    expect(published).toEqual([]);
  });

  it("fails for a commit that is not on the default branch", async () => {
    const { ports, published } = github({ tags: { "v0.2.0": B }, offDefaultBranch: [B] });

    await expect(pinRelease(release("0.2.0", B), ports)).rejects.toThrow(
      `Commit ${B} is not on the default branch of knotum/gadgets.`,
    );
    expect(published).toEqual([]);
  });

  it("fails for a pin file that is invalid on the default branch", async () => {
    const { ports } = github({ pins: '{"products": [{"repository": "knotum/gadgets", "commit": "main"}]}' });

    await expect(pinRelease(release("0.2.0", B), ports)).rejects.toThrow(
      "product-docs.json on the default branch is invalid",
    );
  });

  describe("with a pin pull request open", () => {
    // The proposal was opened when the other product still had an older pin.
    const open = (gadgets: object | undefined): OpenPinPullRequest => ({
      number: 7,
      url: "https://github.com/knotum/docs/pull/7",
      pins: gadgets && pinFile(gadgets).replace('"2.0.0"', '"1.9.0"'),
    });

    it("updates it for a newer release instead of opening a second one", async () => {
      const { ports, published } = github({
        tags: { "v0.3.0": C },
        open: open({ commit: B, version: "0.2.0" }),
      });

      const outcome = await pinRelease(release("0.3.0", C), ports);

      expect(outcome.changed).toBe(true);
      expect(published).toEqual([
        expect.objectContaining({
          branch: "pin-gadgets",
          pullRequest: 7,
          // The change starts from the default branch, not from the old proposal.
          base: BASE,
          pins: pinFile({ commit: C, version: "0.3.0" }),
          body: expect.stringContaining(`compare/${A}...${C}`),
        }),
      ]);
    });

    it("leaves it unchanged for the release that it proposes", async () => {
      const { ports, published } = github({
        tags: { "v0.2.0": B },
        open: open({ commit: B, version: "0.2.0" }),
      });

      expect(await pinRelease(release("0.2.0", B), ports)).toEqual({
        changed: false,
        reason: "https://github.com/knotum/docs/pull/7 already proposes version 0.2.0 of knotum/gadgets.",
      });
      expect(published).toEqual([]);
    });

    it("leaves it unchanged for an older release that is newer than the pin", async () => {
      const { ports, published } = github({
        tags: { "v0.2.0": B },
        open: open({ commit: C, version: "0.3.0" }),
      });

      expect((await pinRelease(release("0.2.0", B), ports)).changed).toBe(false);
      expect(published).toEqual([]);
    });

    it("fails when the proposed version arrives with another commit", async () => {
      const { ports, published } = github({
        tags: { "v0.2.0": C },
        open: open({ commit: B, version: "0.2.0" }),
      });

      await expect(pinRelease(release("0.2.0", C), ports)).rejects.toThrow("A release tag has moved.");
      expect(published).toEqual([]);
    });

    it("replaces a proposal whose pin file cannot be read", async () => {
      for (const proposal of [open(undefined), { ...open(undefined), pins: "not JSON" }]) {
        const { ports, published } = github({ tags: { "v0.2.0": B }, open: proposal });

        expect((await pinRelease(release("0.2.0", B), ports)).changed).toBe(true);
        expect(published[0]).toMatchObject({ pullRequest: 7 });
      }
    });
  });

  it("verifies the release in a dry run and publishes nothing", async () => {
    const { ports, published, asked } = github({ tags: { "v0.2.0": B } });

    const outcome = await pinRelease(release("0.2.0", B), ports, { dryRun: true });

    expect(outcome).toMatchObject({ changed: true, change: { pins: pinFile({ commit: B, version: "0.2.0" }) } });
    expect(outcome).not.toHaveProperty("url");
    expect(published).toEqual([]);
    expect(asked).toEqual(["tag knotum/gadgets v0.2.0", `branch knotum/gadgets ${B}`]);
    await expect(pinRelease(release("0.2.0", C), ports, { dryRun: true })).rejects.toThrow(PinError);
  });
});

describe("GitHubProduct", () => {
  let repository: string;
  let work: string;
  let first: string;
  let second: string;
  let side: string;
  let product: GitHubProduct;

  beforeAll(async () => {
    repository = await mkdtemp(join(tmpdir(), "product-docs-release-"));
    work = await mkdtemp(join(tmpdir(), "product-docs-work-"));
    const commit = async (text: string) => {
      await writeFile(join(repository, "file.txt"), text);
      git(repository, "add", "file.txt");
      git(repository, "commit", "--quiet", `--message=${text}`);
      return git(repository, "rev-parse", "HEAD");
    };

    // The default branch is not called main, to prove that GitHub is asked.
    git(repository, "init", "--quiet", "--initial-branch=trunk");
    first = await commit("first");
    git(repository, "tag", "v0.1.0");
    second = await commit("second");
    git(repository, "tag", "--annotate", "--message=Release", "v0.2.0");
    git(repository, "switch", "--quiet", "--create", "side", first);
    side = await commit("side");
    git(repository, "tag", "v0.3.0");
    git(repository, "tag", "other/refs/tags/v9.9.9");
    git(repository, "switch", "--quiet", "trunk");

    product = new GitHubProduct({ workDirectory: work, url: () => repository });
  });

  afterAll(async () => {
    await rm(repository, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  });

  it("reads the commit of a lightweight and of an annotated tag", async () => {
    expect(await product.releaseCommit("knotum/gadgets", "0.1.0")).toBe(first);
    expect(await product.releaseCommit("knotum/gadgets", "0.2.0")).toBe(second);
    expect(git(repository, "rev-parse", "refs/tags/v0.2.0")).not.toBe(second);
  });

  it("finds no tag for an unknown version or a longer name that ends the same", async () => {
    expect(await product.releaseCommit("knotum/gadgets", "0.4.0")).toBeUndefined();
    expect(await product.releaseCommit("knotum/gadgets", "9.9.9")).toBeUndefined();
  });

  it("tells commits on the default branch from others", async () => {
    expect(await product.onDefaultBranch("knotum/gadgets", second)).toBe(true);
    expect(await product.onDefaultBranch("knotum/gadgets", first)).toBe(true);
    expect(await product.onDefaultBranch("knotum/gadgets", side)).toBe(false);
    expect(await product.onDefaultBranch("knotum/gadgets", "0".repeat(40))).toBe(false);
  });

  it("removes its temporary repository", async () => {
    const { readdir } = await import("node:fs/promises");
    expect(await readdir(work)).toEqual([]);
  });

  it("refuses a release end to end when its tag is on another branch", async () => {
    const site: SiteRepository = {
      base: async () => ({ commit: BASE, pins: pinFile({ commit: first, version: "0.1.0" }) }),
      openPullRequest: async () => undefined,
      publish: async () => "https://github.com/knotum/docs/pull/7",
    };

    await expect(pinRelease(release("0.3.0", side), { product, site })).rejects.toThrow(
      "is not on the default branch",
    );
    expect(await pinRelease(release("0.2.0", second), { product, site })).toMatchObject({ changed: true });
    await expect(pinRelease(release("0.2.0", first), { product, site })).rejects.toThrow(
      `points at ${second}, not at ${first}`,
    );
  });
});

describe("GitHubSite", () => {
  const change: PinChange = {
    branch: "pin-gadgets",
    base: BASE,
    pins: pinFile({ commit: B, version: "0.2.0" }),
    title: "chore: pin gadgets 0.2.0",
    body: "Body\n",
  };
  const COMMIT = "3".repeat(40);
  const pull = (number: number, sha: string, repository = "knotum/docs") => ({
    number,
    html_url: `https://github.com/knotum/docs/pull/${number}`,
    head: { sha, repo: { full_name: repository } },
  });

  /** Answers the GitHub CLI calls of the site and records them. */
  function cli(
    options: {
      branchExists?: boolean;
      verified?: boolean;
      pulls?: object[];
      /** Calls that fail, by the start of their arguments, with the message of the failure. */
      failures?: Record<string, string>;
    } = {},
  ) {
    const calls: { args: string; input?: string }[] = [];
    const run: GitHubCli = async (args, input) => {
      const line = args.join(" ");
      calls.push(input === undefined ? { args: line } : { args: line, input });
      for (const [start, message] of Object.entries(options.failures ?? {})) {
        if (line.startsWith(start)) throw new Error(`gh api failed: gh: ${message}`);
      }

      if (line === "api repos/knotum/docs --jq .default_branch") return "trunk\n";
      if (line === "api repos/knotum/docs/git/ref/heads/trunk --jq .object.sha") return `${BASE}\n`;
      if (line.startsWith("api repos/knotum/docs/contents/product-docs.json?ref=")) {
        return pinFile({ commit: A, version: "0.1.0" });
      }
      if (line === `api repos/knotum/docs/git/commits/${BASE} --jq .tree.sha`) return "1".repeat(40);
      if (line === "api -X POST repos/knotum/docs/git/trees --input -") return JSON.stringify({ sha: "2".repeat(40) });
      if (line === "api -X POST repos/knotum/docs/git/commits --input -") return JSON.stringify({ sha: COMMIT });
      if (line === `api repos/knotum/docs/git/commits/${COMMIT} --jq .verification.verified`) {
        return options.verified === false ? "false\n" : "true\n";
      }
      if (line === "api repos/knotum/docs/git/ref/heads/pin-gadgets --jq .object.sha") {
        if (options.branchExists) return `${C}\n`;
        throw new Error("gh api failed: gh: Not Found (HTTP 404)");
      }
      if (line.startsWith("api repos/knotum/docs/pulls?")) return JSON.stringify(options.pulls ?? []);
      if (line === "api -X POST repos/knotum/docs/pulls --input -") return JSON.stringify(pull(8, COMMIT));
      if (line === "api -X PATCH repos/knotum/docs/pulls/7 --input -") return JSON.stringify(pull(7, C));
      if (line.startsWith("api -X ")) return "{}";
      throw new Error(`unexpected call: ${line}`);
    };
    return { run, calls };
  }
  const site = (run: GitHubCli) => new GitHubSite("knotum/docs", run);

  it("reads the default branch and its pin file", async () => {
    const { run, calls } = cli();

    expect(await site(run).base()).toEqual({
      commit: BASE,
      pins: pinFile({ commit: A, version: "0.1.0" }),
    });
    expect(calls.at(-1)?.args).toBe(
      `api repos/knotum/docs/contents/product-docs.json?ref=${BASE} -H Accept: application/vnd.github.raw+json`,
    );
  });

  it("fails when the default branch has no pin file or cannot be read", async () => {
    const contents = "api repos/knotum/docs/contents/";

    await expect(site(cli({ failures: { [contents]: "Not Found (HTTP 404)" } }).run).base()).rejects.toThrow(
      "knotum/docs has no product-docs.json on its default branch.",
    );
    await expect(site(cli({ failures: { [contents]: "Bad Gateway (HTTP 502)" } }).run).base()).rejects.toThrow(
      "HTTP 502",
    );
  });

  it("finds the open pin pull request of this repository and ignores forks", async () => {
    const fork = pull(5, C, "knotum/docs-fork");

    expect(await site(cli({ pulls: [fork] }).run).openPullRequest("pin-gadgets")).toBeUndefined();
    const { run, calls } = cli({ pulls: [fork, pull(7, B)] });
    expect(await site(run).openPullRequest("pin-gadgets")).toEqual({
      number: 7,
      url: "https://github.com/knotum/docs/pull/7",
      pins: pinFile({ commit: A, version: "0.1.0" }),
    });
    expect(calls[1]?.args).toBe("api repos/knotum/docs/pulls?state=open&base=trunk&head=knotum:pin-gadgets");
    expect(calls[2]?.args).toContain(`?ref=${B}`);
  });

  it("treats a proposal as unreadable only when its pin file does not exist", async () => {
    const contents = "api repos/knotum/docs/contents/";
    const missing = cli({ pulls: [pull(7, B)], failures: { [contents]: "Not Found (HTTP 404)" } });
    const unavailable = cli({ pulls: [pull(7, B)], failures: { [contents]: "Bad Gateway (HTTP 502)" } });

    expect(await site(missing.run).openPullRequest("pin-gadgets")).toMatchObject({ number: 7, pins: undefined });
    // An answer that did not arrive must not let an older release replace the proposal.
    await expect(site(unavailable.run).openPullRequest("pin-gadgets")).rejects.toThrow("HTTP 502");
  });

  it("commits through the API without an author, creates the branch and opens the pull request", async () => {
    const { run, calls } = cli();

    const url = await site(run).publish(change);

    expect(url).toBe("https://github.com/knotum/docs/pull/8");
    expect(calls.map((call) => call.args)).toEqual([
      `api repos/knotum/docs/git/commits/${BASE} --jq .tree.sha`,
      "api -X POST repos/knotum/docs/git/trees --input -",
      "api -X POST repos/knotum/docs/git/commits --input -",
      `api repos/knotum/docs/git/commits/${COMMIT} --jq .verification.verified`,
      "api repos/knotum/docs/git/ref/heads/pin-gadgets --jq .object.sha",
      "api -X POST repos/knotum/docs/git/refs --input -",
      "api repos/knotum/docs --jq .default_branch",
      "api -X POST repos/knotum/docs/pulls --input -",
    ]);
    expect(JSON.parse(calls[1]!.input!)).toEqual({
      base_tree: "1".repeat(40),
      tree: [{ path: "product-docs.json", mode: "100644", type: "blob", content: change.pins }],
    });
    // GitHub signs a commit only when the request names no author or committer.
    expect(JSON.parse(calls[2]!.input!)).toEqual({
      message: "chore: pin gadgets 0.2.0",
      tree: "2".repeat(40),
      parents: [BASE],
    });
    expect(JSON.parse(calls[5]!.input!)).toEqual({ ref: "refs/heads/pin-gadgets", sha: COMMIT });
    expect(JSON.parse(calls[7]!.input!)).toEqual({
      title: "chore: pin gadgets 0.2.0",
      body: "Body\n",
      head: "pin-gadgets",
      base: "trunk",
    });
  });

  it("updates the open pull request first and then moves the branch in one step", async () => {
    const { run, calls } = cli({ branchExists: true });

    const url = await site(run).publish({ ...change, pullRequest: 7 });

    expect(url).toBe("https://github.com/knotum/docs/pull/7");
    expect(calls.slice(4).map((call) => call.args)).toEqual([
      "api -X PATCH repos/knotum/docs/pulls/7 --input -",
      "api repos/knotum/docs/git/ref/heads/pin-gadgets --jq .object.sha",
      "api -X PATCH repos/knotum/docs/git/refs/heads/pin-gadgets --input -",
    ]);
    expect(JSON.parse(calls[4]!.input!)).toEqual({ title: "chore: pin gadgets 0.2.0", body: "Body\n" });
    expect(JSON.parse(calls[6]!.input!)).toEqual({ sha: COMMIT, force: true });
  });

  it("leaves the branch on the old proposal when the pull request cannot be updated", async () => {
    // The next run then sees the old proposal and starts over.
    const { run, calls } = cli({
      branchExists: true,
      failures: { "api -X PATCH repos/knotum/docs/pulls/7": "Bad Gateway (HTTP 502)" },
    });

    await expect(site(run).publish({ ...change, pullRequest: 7 })).rejects.toThrow("HTTP 502");
    expect(calls.some((call) => call.args.includes("git/refs"))).toBe(false);
  });

  it("fails when it cannot tell whether the branch exists", async () => {
    const { run, calls } = cli({
      failures: { "api repos/knotum/docs/git/ref/heads/pin-gadgets": "Bad Gateway (HTTP 502)" },
    });

    await expect(site(run).publish(change)).rejects.toThrow("HTTP 502");
    expect(calls.some((call) => call.args.includes("git/refs"))).toBe(false);
  });

  it("leaves the branch alone when GitHub did not sign the commit", async () => {
    const { run, calls } = cli({ verified: false });

    await expect(site(run).publish(change)).rejects.toThrow("GitHub did not sign the pin commit");
    expect(calls.some((call) => /refs|pulls/.test(call.args))).toBe(false);
  });
});

describe("the pin command", () => {
  async function run(
    argv: string[],
    options: { env?: Record<string, string>; github?: ReturnType<typeof github>; root?: string } = {},
  ) {
    let stdout = "";
    let stderr = "";
    const code = await main(argv, {
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
      env: options.env ?? {},
      root: options.root ?? "/nonexistent",
      ...(options.github ? { ports: () => options.github!.ports } : {}),
    });
    return { code, stdout, stderr };
  }

  it("takes the release from the environment and reports the pull request", async () => {
    const result = await run([], {
      env: { RELEASE_REPOSITORY: "knotum/gadgets", RELEASE_VERSION: "0.2.0", RELEASE_COMMIT: B },
      github: github({ tags: { "v0.2.0": B } }),
    });

    expect(result).toEqual({
      code: 0,
      stdout: "Opened https://github.com/knotum/docs/pull/7: chore: pin gadgets 0.2.0\n",
      stderr: "",
    });
  });

  it("prefers options over the environment and reports an update", async () => {
    const result = await run(["--repository", "knotum/gadgets", "--version", "0.3.0", "--commit", C], {
      env: { RELEASE_REPOSITORY: "knotum/widgets", RELEASE_VERSION: "0.2.0", RELEASE_COMMIT: B },
      github: github({
        tags: { "v0.3.0": C },
        open: { number: 7, url: "https://github.com/knotum/docs/pull/7", pins: pinFile({ commit: B, version: "0.2.0" }) },
      }),
    });

    expect(result.stdout).toBe("Updated https://github.com/knotum/docs/pull/7: chore: pin gadgets 0.3.0\n");
  });

  it("exits with 0 when nothing changes", async () => {
    const result = await run(["--repository", "knotum/gadgets", "--version", "0.1.0", "--commit", A], {
      github: github({ tags: { "v0.1.0": A } }),
    });

    expect(result).toMatchObject({
      code: 0,
      stdout: "No change: Version 0.1.0 of knotum/gadgets is pinned already.\n",
    });
  });

  it("exits with 1 for a refused release and does not repeat a malformed value", async () => {
    for (const repository of ["knotum/nope\n::error::x", "knotum/x ##[add-mask]pin", "[a](https://example.com)/b"]) {
      const result = await run(["--repository", repository, "--version", "0.2.0", "--commit", B], {
        github: github({}),
      });

      expect(result).toEqual({
        code: 1,
        stdout: "",
        stderr: "error: The repository must be a GitHub owner/name such as knotum/sheetsmith.\n",
      });
    }

    const unknown = await run(["--repository", "knotum/nope", "--version", "0.2.0", "--commit", B], {
      github: github({}),
    });
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("knotum/nope is not a product in product-docs.json.");
  });

  it("writes the result to the step summary of a workflow run", async () => {
    const directory = await mkdtemp(join(tmpdir(), "product-docs-summary-"));
    const summary = join(directory, "summary.md");
    const { execFile } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");

    try {
      const code = await new Promise((resolve) =>
        execFile(
          process.execPath,
          [fileURLToPath(new URL("../../src/lib/product-docs/pin-cli.ts", import.meta.url))],
          {
            env: {
              ...process.env,
              GITHUB_STEP_SUMMARY: summary,
              GITHUB_REPOSITORY: "knotum/docs",
              RELEASE_REPOSITORY: "not a repository",
            },
          },
          (failure) => resolve(failure?.code ?? 0),
        ),
      );

      // The notice is refused before anything is asked of GitHub.
      expect(code).toBe(1);
      expect(await readFile(summary, "utf8")).toBe(
        "error: The repository must be a GitHub owner/name such as knotum/sheetsmith.\n\n",
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("exits with 2 for unknown options, a missing site repository and other failures", async () => {
    expect((await run(["--tag", "v1"])).code).toBe(2);
    expect((await run(["extra"])).code).toBe(2);

    const missing = await run(["--repository", "knotum/gadgets", "--version", "0.2.0", "--commit", B]);
    expect(missing).toMatchObject({ code: 2, stderr: "error: GITHUB_REPOSITORY must name the documentation repository.\n" });

    const broken = github({ tags: { "v0.2.0": B } });
    broken.ports.site.publish = async () => {
      throw new Error("gh pr create failed: HTTP 403");
    };
    const failed = await run(["--repository", "knotum/gadgets", "--version", "0.2.0", "--commit", B], { github: broken });
    expect(failed).toMatchObject({ code: 2, stderr: "error: gh pr create failed: HTTP 403\n" });
  });

  it("prints the new pin file in a dry run", async () => {
    const result = await run(["--dry-run", "--repository", "knotum/gadgets", "--version", "0.2.0", "--commit", B], {
      github: github({ tags: { "v0.2.0": B } }),
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      `Dry run: would commit "chore: pin gadgets 0.2.0" to the branch pin-gadgets with this product-docs.json:\n\n${pinFile({ commit: B, version: "0.2.0" })}`,
    );
  });

  it("prints its help", async () => {
    expect(await run(["--help"])).toMatchObject({ code: 0, stderr: "" });
  });
});

describe("the pin workflow", () => {
  it("passes values of the notice to the command only through the environment", async () => {
    const workflow = await readFile(
      new URL("../../.github/workflows/pin-product.yml", import.meta.url),
      "utf8",
    );
    const untrusted = workflow
      .split("\n")
      .filter((line) => /\$\{\{[^}]*(client_payload|inputs\.)/.test(line));

    expect(untrusted.length).toBeGreaterThan(0);
    for (const line of untrusted) {
      // An environment variable or the concurrency group, never a script line.
      expect(line).toMatch(/^\s+(RELEASE_[A-Z]+|group): /);
    }
    expect(workflow).toContain("run: node src/lib/product-docs/pin-cli.ts\n");
    // A waiting notice is queued, never cancelled by a newer one.
    expect(workflow).toMatch(/concurrency:\n {2}group: pin-.*\n {2}queue: max\n/);
  });
});
