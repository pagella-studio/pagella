export type GitRequest = (
  | { operation: "status" | "init" | "stageAll" | "unstageAll" | "history" | "graph" }
  | { operation: "stage" | "unstage" | "resolve"; path: string }
  | { operation: "show"; hash: string }
  | { operation: "diff"; path: string; staged: boolean }
  | { operation: "commit"; message: string }
  | { operation: "fetch" | "remoteInfo"; remote: string }
  | { operation: "pull"; remote: string; target: string; token: string; merge: boolean }
  | { operation: "push" | "publish" | "sync" | "setUpstream"; remote: string; target: string; token: string }
  | { operation: "addRemote"; name: string; url: string }
  | { operation: "switchBranch" | "createBranch"; branch: string }
) & { revision?: string };

export type GitResponse =
  | { kind: "notRepository"; parent: string | null }
  | {
      kind: "repository";
      branch: string | null;
      hasCommits: boolean;
      revision: string;
      merging: boolean;
      upstream: string | null;
      upstreamRemote: string | null;
      upstreamBranch: string | null;
      ahead: number;
      behind: number;
      branches: string[];
      remotes: string[];
      changes: Array<{
        path: string;
        originalPath: string | null;
        index: string;
        worktree: string;
        untracked: boolean;
        conflicted: boolean;
      }>;
    }
  | { kind: "remote"; fetchUrl: string; pushUrl: string; token: string; commits: string; branches: string[] }
  | string
  | null;
