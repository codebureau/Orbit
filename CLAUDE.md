@AGENTS.md

# Claude Code specifics

- The main session plans, designs and writes issues. Developer agents may run in parallel on
  independent slices, each with `isolation: "worktree"`.
- Use a separate Tester agent for date, supply, sync and sign-in changes.
- The main session removes a worktree and its local branch after the PR merges.
