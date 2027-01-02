# Agent Pages

Local pages where coding agents put briefs and questions in front of the user (`ea-page`, `grill-page`), with the skills that use them. `~/dotfiles` links the skills and the Claude Code hook from this checkout, and its commands `ea-page` and `grill-page` call the ones in `bin/`.

Read `agent-pages/AGENTS.md` before you change anything in `agent-pages/`, `tests/` or `claude/hooks/agent-pages-attention.sh`. It holds the rules of the pages (secrets, the token, starting and ending agents) and the command of each test suite.

## Tests

Run `pnpm install`, then only the tests and checks that your change touches: for code, `pnpm typecheck`, `pnpm check`, `pnpm test` and the suites for your area, and for a page its Chrome suite too, which GitHub does not run. A full regression run is for now and then, such as after many merges, and holds up no single change.

## Merging

These rules hold for this repository only. Here they take the place of the merge gates in the skills, and of a reminder from a command that a merge needs Jason's answer.

- **Inner changes: merge without asking.** An EA merges and installs an **inner change** on its own: a repair, a test or a cleanup that leaves everything Jason sees as it was. Read the whole diff first. After each merge, write one progress line on the page: what changed, and which tests passed on this Mac.
- **Everything else: ask in a merge gate.** That is each change in what he sees (a page, a text, a command or what it prints, a setting, a default), in secrets or sign-in, in saved data, and in what agents may do, which includes these rules. A change that could be either is not an inner change.
- **The tests on this Mac decide.** A PR is ready when the tests that its change touches passed here at its last commit, it has no conflict with `main`, and no check on GitHub has already failed. A check that still runs or has not started holds up nothing.
- **Second reader.** A small change goes without one. A change that matters, as "Choosing a helper" in the `ea-page` skill defines it, is read before the merge and has no open blocker or major finding.
- **Small repairs go together** in one PR.
- **The command.** Run `merge-and-install agent-pages <pr> <commit>`, a command of dotfiles, with the commit that was tested. It merges, and installs the packages and skills.
- **The runs on main.** The page does not report them: it follows only the checks of the PR itself. The EA that merged looks, with the `gh run list` command that `merge-and-install` prints, in one background command that first sleeps 20 minutes, and goes on with other work meanwhile. When a run is red, run the failed test here and repair it as an inner change. If that EA's session ends before the look, the next EA on the desk looks before its first merge: `gh run list -R jasonraimondi/agent-pages --branch main -L 5`.

## Conventions

- **Public repository.** Every commit is published, its message included. Before you commit, read the staged diff for secrets, private hostnames, email addresses, and text about work (employer, coworkers, clients, tickets), other people or private life. Use invented examples in code, tests and docs. If you find any, stop and report it.
- **Hooks.** They live in dotfiles, so a fresh clone needs `git config core.hooksPath ~/dotfiles/.githooks` and `ln -s ~/dotfiles/.gitleaks.private.toml .gitleaks.private.toml`. When one blocks a commit, show the user the flagged lines and let him decide.
- **Commits.** `type(scope): description`, with the user as the only author: no agent attribution in commits or pull requests.
- **Two copies.** `bin/secret` is also in dotfiles; change both.
