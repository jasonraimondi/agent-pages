# Agent Pages

Agent Pages shows local web pages where coding agents give you information and ask you questions. You read and answer in the browser. The agent waits for your answer, then continues its work.

This is a personal tool. It is made for one user on one Mac.

## Pages

- **Briefs** (`ea-page`): an agent shows the status of its work. You answer its questions and send it new work.
- **Grills** (`grill-page`): an agent asks a set of questions to make a plan clear before the work starts.
- **Later**: a list of the brief items that you put off. You can answer them when you want.
- **Notebook**: the notes and plans in the folder that `AI_NOTEBOOK_PATH` names, to read. This page shows only when that folder is there.
- **Slack**: a list of the Slack conversations that wait for your answer. This page is off until you turn it on.

One local server supplies all the pages. The address contains a secret token. Do not share the address.

## Install

You must have Git and Node. If `mise` is installed, the script uses it to get the correct version of Node.

```bash
git clone https://github.com/jasonraimondi/agent-pages.git ~/Code/jason/agent-pages
bash ~/Code/jason/agent-pages/agent-pages/install.sh
```

Then make these parts available to your agents:

1. Add `bin/` to your `PATH`.
2. Link each folder in `skills/personal/` into the skills folder of your agent, for example `~/.claude/skills/`.

Some functions use other tools: Herdr to start agents, `gh` for pull requests, and `linear` for tickets.

## Use

An agent usually runs the commands. To see all of them, use `--help`:

```bash
ea-page --help
grill-page --help
```

## Develop

```bash
pnpm install
pnpm typecheck
pnpm check
pnpm test
```

Before you change the code, read [`AGENTS.md`](AGENTS.md) and [`agent-pages/AGENTS.md`](agent-pages/AGENTS.md). They contain the rules and the commands for the other tests. [`GLOSSARY.md`](GLOSSARY.md) gives the meaning of the terms. [`CHANGELOG.md`](CHANGELOG.md) lists the changes that can break an installation.
