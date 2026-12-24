import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { git, GitError, type GitOptions } from "./git-snapshot.ts";
import {
  PinError,
  type OpenPinPullRequest,
  type PinChange,
  type ProductRepository,
  type SiteRepository,
} from "./pin-release.ts";
import { PINS_PATH } from "./pins.ts";

/** Longest time one request to GitHub may take, in seconds. */
const TIMEOUT_SECONDS = 120;

/**
 * Asks a product repository on GitHub with Git. Product repositories are
 * public, so this needs no token and trusts nothing but GitHub's answer.
 */
export class GitHubProduct implements ProductRepository {
  readonly #workDirectory: string;
  readonly #url: (repository: string) => string;

  constructor(options: {
    /** Directory for a temporary repository, which is removed again. */
    readonly workDirectory: string;
    /** Where a repository is fetched from. Tests name local repositories. */
    readonly url?: (repository: string) => string;
  }) {
    this.#workDirectory = options.workDirectory;
    this.#url = options.url ?? ((repository) => `https://github.com/${repository}.git`);
  }

  async releaseCommit(repository: string, version: string): Promise<string | undefined> {
    const tag = `refs/tags/v${version}`;
    const output = await git(
      this.#workDirectory,
      ["ls-remote", "--end-of-options", this.#url(repository), tag, `${tag}^{}`],
      { timeoutSeconds: TIMEOUT_SECONDS },
    );
    // A pattern also matches longer ref names, so compare the names exactly.
    const refs = new Map(
      output
        .toString("utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t").reverse() as [string, string]),
    );
    // An annotated tag is listed twice. The second entry names its commit.
    return refs.get(`${tag}^{}`) ?? refs.get(tag);
  }

  async onDefaultBranch(repository: string, commit: string): Promise<boolean> {
    const directory = await mkdtemp(join(this.#workDirectory, "product-"));
    const local: GitOptions = { gitDirectory: true };
    const remote: GitOptions = { gitDirectory: true, timeoutSeconds: TIMEOUT_SECONDS };

    try {
      await git(directory, ["init", "--bare", "--quiet", "--object-format=sha1", directory], local);
      await git(directory, ["remote", "add", "origin", this.#url(repository)], local);

      const head = await git(directory, ["ls-remote", "--symref", "origin", "HEAD"], remote);
      const branch = /^ref: (refs\/heads\/[^\t\n]+)\tHEAD$/m.exec(head.toString("utf8"))?.[1];
      if (!branch) {
        throw new PinError(`Cannot tell the default branch of ${repository}.`);
      }

      // Commits are enough to tell whether one is an ancestor of another.
      await git(
        directory,
        ["fetch", "--quiet", "--no-tags", "--filter=tree:0", "origin", `+${branch}:refs/default`],
        remote,
      );
      return await git(directory, ["merge-base", "--is-ancestor", commit, "refs/default"], remote).then(
        () => true,
        (cause) => {
          if (cause instanceof GitError && cause.missing) throw cause;
          return false;
        },
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

/** Runs the GitHub CLI with `args`, sends `input` to it and returns its output. */
export type GitHubCli = (args: readonly string[], input?: string) => Promise<string>;

/** Runs `gh` with the token of the environment. */
export const gh: GitHubCli = (args, input) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      "gh",
      [...args],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: TIMEOUT_SECONDS * 1000 },
      (failure, stdout, stderr) => {
        if (!failure) return resolve(stdout);
        const missing = (failure as NodeJS.ErrnoException).code === "ENOENT";
        reject(
          new Error(
            missing
              ? "The GitHub CLI (gh) is not installed or not on the PATH."
              : `gh ${args.slice(0, 3).join(" ")} failed: ${stderr.trim() || failure.message}`,
          ),
        );
      },
    );
    child.stdin?.end(input ?? "");
  });

/**
 * The documentation repository on GitHub, through the GitHub CLI.
 *
 * The pin commit is created with the Git database API and without author
 * or committer, so GitHub signs it for the app that the token belongs to.
 */
export class GitHubSite implements SiteRepository {
  readonly #repository: string;
  readonly #gh: GitHubCli;
  #defaultBranch: Promise<string> | undefined;

  constructor(repository: string, cli: GitHubCli = gh) {
    this.#repository = repository;
    this.#gh = cli;
  }

  #api(path: string): string {
    return `repos/${this.#repository}/${path}`;
  }

  #branch(): Promise<string> {
    this.#defaultBranch ??= this.#gh(["api", `repos/${this.#repository}`, "--jq", ".default_branch"]).then(
      (name) => name.trim(),
    );
    return this.#defaultBranch;
  }

  #pins(commit: string): Promise<string> {
    return this.#gh([
      "api",
      this.#api(`contents/${PINS_PATH}?ref=${commit}`),
      "-H",
      "Accept: application/vnd.github.raw+json",
    ]);
  }

  #post(method: "POST" | "PATCH", path: string, body: unknown): Promise<string> {
    return this.#gh(["api", "-X", method, this.#api(path), "--input", "-"], JSON.stringify(body));
  }

  async base(): Promise<{ commit: string; pins: string }> {
    const branch = await this.#branch();
    const commit = (
      await this.#gh(["api", this.#api(`git/ref/heads/${branch}`), "--jq", ".object.sha"])
    ).trim();
    return { commit, pins: await this.#pins(commit) };
  }

  async openPullRequest(branch: string): Promise<OpenPinPullRequest | undefined> {
    const list = JSON.parse(
      await this.#gh([
        "pr",
        "list",
        "--repo",
        this.#repository,
        "--head",
        branch,
        "--state",
        "open",
        "--json",
        "number,url,headRefOid,isCrossRepository",
      ]),
    ) as { number: number; url: string; headRefOid: string; isCrossRepository: boolean }[];

    // A fork can name a branch the same way. Only this repository counts.
    const own = list.find((pullRequest) => !pullRequest.isCrossRepository);
    if (!own) return undefined;

    return {
      number: own.number,
      url: own.url,
      pins: await this.#pins(own.headRefOid).catch(() => undefined),
    };
  }

  async publish(change: PinChange): Promise<string> {
    const baseTree = (
      await this.#gh(["api", this.#api(`git/commits/${change.base}`), "--jq", ".tree.sha"])
    ).trim();
    const tree = JSON.parse(
      await this.#post("POST", "git/trees", {
        base_tree: baseTree,
        tree: [{ path: PINS_PATH, mode: "100644", type: "blob", content: change.pins }],
      }),
    ) as { sha: string };
    const commit = JSON.parse(
      await this.#post("POST", "git/commits", {
        message: change.title,
        tree: tree.sha,
        parents: [change.base],
      }),
    ) as { sha: string };

    // The branch only ever points at a commit that GitHub signed.
    const verified = (
      await this.#gh(["api", this.#api(`git/commits/${commit.sha}`), "--jq", ".verification.verified"])
    ).trim();
    if (verified !== "true") {
      throw new PinError(
        `GitHub did not sign the pin commit ${commit.sha}. Run the workflow with the token of a GitHub App.`,
      );
    }

    // The branch moves in one step, so an open pull request never loses its commits.
    const ref = `heads/${change.branch}`;
    const exists = await this.#gh(["api", this.#api(`git/ref/${ref}`), "--jq", ".object.sha"]).then(
      () => true,
      () => false,
    );
    if (exists) {
      await this.#post("PATCH", `git/refs/${ref}`, { sha: commit.sha, force: true });
    } else {
      await this.#post("POST", "git/refs", { ref: `refs/${ref}`, sha: commit.sha });
    }

    if (change.pullRequest !== undefined) {
      const number = String(change.pullRequest);
      await this.#gh(
        ["pr", "edit", number, "--repo", this.#repository, "--title", change.title, "--body-file", "-"],
        change.body,
      );
      return (
        await this.#gh(["pr", "view", number, "--repo", this.#repository, "--json", "url", "--jq", ".url"])
      ).trim();
    }

    const created = await this.#gh(
      [
        "pr",
        "create",
        "--repo",
        this.#repository,
        "--base",
        await this.#branch(),
        "--head",
        change.branch,
        "--title",
        change.title,
        "--body-file",
        "-",
      ],
      change.body,
    );
    return created.trim().split("\n").at(-1) ?? "";
  }
}
