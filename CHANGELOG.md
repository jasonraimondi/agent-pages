# Changelog

A breaking change gets a dated entry at the top: what changed, and the commands that a machine already set up needs. Entries from before 2026-12-31 are in the changelog of [dotfiles](https://github.com/jasonraimondi/dotfiles/blob/main/CHANGELOG.md).

## 2027-01-01: Build the browser pages

After pulling by hand, run `bash agent-pages/install.sh` in each checkout. `ea-page` and `grill-page` need a matching build before they can send anything. A running server stays up. After `pnpm install` in a development checkout, run `node agent-pages/build.ts`.

## 2026-12-31: pnpm installs the packages

`pnpm-lock.yaml` and `pnpm-workspace.yaml` replace `package-lock.json` and `.npmrc`, and the pages need `effect`, `hono` and `@hono/node-server`. Until the packages are installed, `ea-page` and `grill-page` refuse to run, and a running server goes on. `merge-and-install` does it; after a pull by hand, run:

```bash
bash agent-pages/install.sh   # A checkout that is in use; fetches its own pnpm
pnpm install                  # A checkout for development, in place of `npm ci`
```

## 2026-12-31: the agent pages have a repository of their own

The pages, their commands, tests and skills come from `jasonraimondi/dotfiles`, with their history and the same folder layout. In the history, `jasonraimondi/dotfiles#182` is a pull request of that repository.
