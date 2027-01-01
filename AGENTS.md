# Agent Pages

Local pages where coding agents put briefs and questions in front of the user (`ea-page`, `grill-page`), with the skills that use them. `~/dotfiles` links the skills and the Claude Code hook from this checkout, and its commands `ea-page` and `grill-page` call the ones in `bin/`.

Read `agent-pages/AGENTS.md` before you change anything in `agent-pages/`, `tests/` or `claude/hooks/agent-pages-attention.sh`. It holds the rules of the pages (secrets, the token, starting and ending agents) and the command of each test suite.

## Tests

Run `pnpm install`, then `pnpm typecheck`, `pnpm check`, `pnpm test` and the suites for your area. GitHub runs the suites without a browser and the WebKit one. It does not run the Chrome suites, so run those here before a merge.

## Conventions

- **Public repository.** Every commit is published, its message included. Before you commit, read the staged diff for secrets, private hostnames, email addresses, and text about work (employer, coworkers, clients, tickets), other people or private life. Use invented examples in code, tests and docs. If you find any, stop and report it.
- **Hooks.** They live in dotfiles, so a fresh clone needs `git config core.hooksPath ~/dotfiles/.githooks` and `ln -s ~/dotfiles/.gitleaks.private.toml .gitleaks.private.toml`. When one blocks a commit, show the user the flagged lines and let him decide.
- **Commits.** `type(scope): description`, with the user as the only author: no agent attribution in commits or pull requests.
- **Merge.** Once the user approved a pull request, run `merge-and-install agent-pages <pr> <commit>` with the commit that was tested, a command of dotfiles. It merges, and installs the packages and skills.
- **Two copies.** `bin/secret` is also in dotfiles; change both.
