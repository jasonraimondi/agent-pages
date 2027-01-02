# Agent Pages

How the local pages of `ea-page` and `grill-page` work, and the rules that a change to them has to keep. The rest of the repository is covered by `../AGENTS.md`.

## Commands

Run these from the root of the checkout, after `pnpm install`: the pages and their tests need its packages. Your pnpm fetches and runs the version that `package.json` names.

```bash
bash -O extglob -c 'node --test --test-global-setup=./tests/build-pages.ts --test-concurrency=16 tests/!(agent-pages-browser*|agent-pages-webkit*).test.ts'  # Every suite but the browser ones, in parallel
node --test --test-global-setup=./tests/build-pages.ts --test-concurrency=1 tests/agent-pages-browser-*.test.ts  # All pages in a Chrome without a window, one file at a time; skipped where there is none. GitHub does not run them, so run the files for your area before a merge
pnpm exec playwright install webkit  # Install the WebKit that the next command drives; repeat after a Playwright update
node --test --test-global-setup=./tests/build-pages.ts tests/agent-pages-webkit.test.ts  # The engine of Safari on a phone size; skipped where there is no WebKit
bash agent-pages/install.sh       # Install packages and build all six pages
bash tests/agent-pages-attention-hook.test.sh  # Feed the Claude Code hook fake requests, with a stub for curl
pnpm typecheck                   # Type check the pages and their tests
pnpm check                       # Format, lint and type check the new code with Vite+; `pnpm check --fix` corrects it
pnpm test                        # The Vitest tests, which are those of the new code
node agent-pages/build.ts        # Rebuild in a development checkout after pnpm install
```

Each suite is named for what it covers, so run the one for your area alone while you work.

## Pages and the server

`agent-pages/` serves the local pages where agents put things in front of the user. The files at its root are shared: the server, HTTP and storage helpers, file excerpts and CLI plumbing. Each page is a subfolder (`grill/`, `ea/`, `slack/`, `later/`, `notebook/`) with its own `server.ts` routes and HTML under `web/`, and a `cli.ts` when agents push to it. The commands that wait for the user (`ea-page wait`, `grill-page wait`) and those that start the server need the folder of `home()` in `store.ts` on a disk with hard links, because the locks that let only one of them wait or start it are made with one (`withLock`). So do the folder of each grill and each desk, because a new round, a submission, a claim and the use of an approval are made with a link too.

To add a page, export a `Page` from a new subfolder, list it in `agent-pages/page-list.ts` before the grill page, and add its launcher to `bin/`. What a page says of desks and tenants is optional. Its routes are a Hono app, which `mounted` of `src/http/routes.ts` puts below its mount; `later/` and `slack/` still answer in a `handle` of their own. The server checks the token, the origin, the tenant and `localOnly` before it calls the page, and the routes match the path as it was checked, not decoded. A route of Briefs or Grills answers on the response of Node through `sent`, and HEAD gets 404 there, as `refuseHead` says. An answer of Hono such as `c.html()` has none of the security headers of `http.ts`, and `c.req.json()` has no limit, so send the HTML of a page with `sendAsset` and read a body with `readJsonBody`. Each new route of a page with an app needs its line in `tests/agent-pages-routes.test.ts`, with the checks that it has. The page then appears in the switcher that every page loads through `web/shell/navigation.ts`, and its `related()` puts links to it on the other pages, matched by the terminal of the agent session. A page that a tenant must never open on, although it stands before the grill page, sets `opensNoTenant`. One that holds things that wait on nobody counts them in `aside()`: its tab comes last and shows a plain number. The tabs have no room for a fifth name on a phone or in the sidebar, so a page with `isIcon` stands beside the gear instead.

The server sends every link: a page follows the `links` of a response, and an action that is not allowed now has no link.

### Plan usage

The header and Settings ask `api/usage` only while visible. One server shares the result across tenants for a minute, even an empty result. `src/usage/usage.ts` runs OpenUsage without arguments, so it reads only cached numbers. Keep provider and resource names on the allowlists there. Account keys and display names can identify the user. Tests set `AGENT_PAGES_OPENUSAGE` in `tests/page-harness.ts` so the real helper never runs.

### Counting uses (`src/telemetry/`)

`server.ts` gives each finished request that is in `COUNTED` of `features.ts` to the `Telemetry` of `telemetry.ts`. That holds the switch of the settings, and `sending.ts` sends each use as an OTLP log to the OpenObserve of the user. The switch is off at first, and then nothing is kept, read or sent.

- A new route goes into `COUNTED`, or into `NOT_COUNTED` of `tests/agent-pages-routes.test.ts` when a page or an agent asks it by itself. That test finds the routes of `server.ts`, `slack/` and `later/` by their `rest === '…'` and `case 'GET …'`, so keep those forms.
- A `Use` holds names from fixed lists and numbers, never a text, title, path, id or address. What only a handler knows goes in through a `note…` function of `counting.ts`. A new feature or field also needs its line in `tests/agent-pages-telemetry.test.ts`, which lists by itself what may leave and has to use every feature.
- Count a feature by a request that it makes anyway. One that makes none, such as the viewer or Next, goes into `IN_BROWSER` and gets an address of its own, `api/uses/<feature>`. The address is all that the server reads, so nothing else that is posted there can reach a record. The page calls `tellUse` of `web/shared/uses.ts` after it has done what the user asked, and that waits for nothing and shows no failure. It has the links from `api/pages`, which sends them only while the switch is on, and each press of the switch makes every open page ask again. Their `ms` is the time of that small request, not of the feature.
- Build the request in `sending.ts` and not with `OtlpLogger` or `OtlpResource.fromConfig` of Effect: those add what `OTEL_RESOURCE_ATTRIBUTES` holds.
- `~/.cache/grill-page/telemetry.json` holds the switch and the address, and only a page sets them. The server reads it once, when it starts. The press that turns it on names the address that the page shows, and the field is fixed while it is on, so no sign-in goes to an address that he did not press for. Whoever has the address of the pages can press too.
- A `Run` is everything that belongs to one address: the waiting records, the sign-in and what came of them. Each press ends it, so nothing of it reaches the next address. Keep such state nowhere else.
- `bin/secret AGENT_PAGES_TELEMETRY_AUTH` reads the sign-in at the first record after a start or a press, without a press of its own. It is the whole Authorization header. One that is missing, has another form or is refused is forgotten, and read again at a record 10 minutes later at the earliest, or after a press. It goes into no answer, file, log or message. `deny` rules in the `claude/settings.json` of dotfiles keep a Claude agent from fetching it in the usual ways.
- The server follows no redirect, and no message repeats an address that it refuses, because a sign-in can be in it.
- In a test, `AGENT_PAGES_TELEMETRY_SECRET` names the program that prints the sign-in, and `startPages` sets it to none. `tests/fake-store.ts` has the store and the program.

### Saved files

- A file that is read, changed and written back goes through `readSaved`. It gives null only when there is no file and throws `DamagedFile` for one that cannot be read, so nothing writes over what can still be repaired. `readJson` turns any failure into null, which is only for a file that nobody misses and for a look that must go on.
- Submit writes the submission and then the desk. `submitted` in `desk.json` names the last submission whose answers are off the drafts, and `takeOffSent` finishes a Submit that was cut off by it. Code that builds a new desk, as `carryOver` does, has to take the field along: without it a desk counts as one from an older version, and its answers can go out twice.
- The rounds and sessions of a grill are written only with `replaceFile` and `createFile` of `src/files.ts`, drafts included, never with `writeJson`: those sync to the disk, so a power loss cannot cut off a round with every answer in it, and no test can see a sync that is missing.
- A server that is killed in a save leaves a draft file with the text of the user. `sweepAnswers` removes those of each desk when a server starts, except the ones whose process lives. A new kind of file with text of the user needs its name there.
- A submission that cannot be read ends no `wait` and is not claimed. `ea-page next` names it.
- Whatever a `wait` takes, so that no other prints it, it takes and prints in one `tell` of `src/waiting/command.ts`, which no signal interrupts. Ask Herdr, sleep or wait for anything else before that, because a claim held meanwhile is lost to a second signal. Give each new kind of news a row in `NEWS` of `tests/agent-pages-wait-commands.test.ts`.

### Packages

A push from newer code stops the running server before it starts its own, so a package that is missing at that moment would leave the user without a server. `installed.ts` compares the `dependencies` of `pnpm-lock.yaml`, and what those need, with `node_modules`. `run-cli.sh` loads it through `guard.ts` before each command, and `ensureServer` asks again just before it stops a server. Then it also runs `serve.ts --check`, which loads the code of the new server, checks the build and exits, and a failure leaves the old server running.

- `installed.ts` and `guard.ts` import only Node built-ins and each other, because they run while packages can be missing.
- `serve.ts --check` ends before the first statement that acts, so a module of the server does nothing outside its own process while it is imported.
- `version()` hashes the locked runtime packages, so a push after an update of one replaces the server. A copy of `agent-pages/` in a test needs `pnpm-lock.yaml` and `node_modules` beside it, which `installIn` of `tests/page-harness.ts` links. It also copies the test build. Use the global setup above for a suite so every test process shares one temporary build. A single file run alone builds its own.
- On a checkout whose server or commands are in use, install with `agent-pages/install.sh`: `pnpm install` by hand changes `node_modules` under them. With matching runtime packages the script first tries a complete build in `dist/`, then a local build with the locked development packages. Otherwise it installs development tools too and builds under `node_modules.new/`. Only a successful build replaces the pages and packages. A command refuses a missing or stale build before sending anything. See ADR 0004. A second install waits for the first. It gets its pnpm through the npm of Node, so a machine needs none.
- Both look only at the root `package.json`. Before a package of the workspace gets `dependencies` of its own, teach them to `installed.ts` and `install.sh`.

### New code

`docs/adr/0003-agent-pages-effect-with-a-build-step.md` says where the pages go: Effect, Vite+ and React. New and rewritten code goes in `agent-pages/src/`, with its Vitest tests beside it. Node runs it as it stands, so use only TypeScript that it can strip. Import each module of Effect by its own path (`import * as Effect from 'effect/Effect'`): all of `effect` costs each command about 0.07 seconds more. The suites in `tests/` stay on `node:test`. `version()` leaves out `*.test.ts`, so an edit to a test replaces no server.

`@effect/vitest` is installed ahead of the code that will use it, so that pieces written side by side do not collide in the lockfile. Do not remove it as unused while the rewrite goes on.

`pnpm check` covers that folder, the TypeScript and TSX in `web/`, and `vite.config.ts`. Do not format or lint the rest: move a file into `src/` when you rewrite it, and the limit shrinks with each piece. `ignorePatterns` in `vite.config.ts` is the limit. Once nothing old is left, delete it, and `pnpm typecheck` with it, because `pnpm check` then checks all types.

### Commands (`src/commands/`)

`runCli` in `src/commands/cli.ts` runs each command of both pages, and `ea/cli.ts` and `grill/cli.ts` hold only the usage text. They load the commands with `import()`, so that `--help` and `stop` do not wait for the code of the server.

- A `Command` reads its arguments and the files that they name before it gives its Effect, because a signal cannot interrupt a read from a terminal or a pipe once `runCommand` listens for it.
- An agent reads the message of whatever a command throws. Inside an Effect that needs `failThrown`, or the agent gets a stack.
- A command that notes what the agent has heard, or uses something up, does that and prints in one `printTaken`. Everything else it prints with `console.log`.
- Only `ensureServer` in `client.ts` starts or replaces a server, and no signal interrupts it between the end of the old server and the first answer of the new one.

### What an agent sends

`schema.ts` holds the `zod` schema of each kind of field, and `parse`, which puts all wrong fields in one error. `question.ts`, `excerpt.ts`, `pictures.ts`, `media.ts` and `ea/brief.ts` build what an agent sends from them. Give every schema its own message, because an agent reads it after the path of the field: the messages of `zod` do not say what to send. A check between fields goes in `checked`, because `refine` on an object does not run while one of its fields is wrong. An object keeps the fields in the order of its shape, and the pages compare the JSON of an item with the stored one, so another order in a shape would drop the answers of the user. In a round, mistakes in `questions` hide those in `settled`, which `src/rounds/asked.ts` still reads by hand and which stops at its first. After a push the command compares what was sent with what the schemas made of it, and warns about each field that is gone or has another type, so a schema that renames a field or changes its type gives a false warning. Only the server and the commands import `zod`; the browser bundle must leave it out.

### Sounds and videos

They go the way of a picture: the same fields, the folder `pictures/` and the route `api/picture`. `media.ts` takes only what both Safari and Chrome play, and Safari plays a video only from a server that answers ranges (`sendMediaIn`).

A push can give an item new elements while the user listens. `Player` in `web/shared/Player.tsx` moves the old player into them within the same drawing, because a browser stops one only when it is still off the page afterwards. So give a player no other way onto the page, except in the viewer. It finds the old player by item and address, because two items can show the same file. A player that a fold hides pauses and keeps its place (`pauseHidden`). A tab that plays does not reload by itself.

### The viewer

A plain click on a picture, or on an attachment that is a picture, sound or video, opens it in the one `<dialog>` that `view` in `web/shared/dialog.ts` makes. The link stays a link to the file, so a click with a key held opens a tab.

- The dialog stands in `body`, outside of what a page draws, so no update takes it away or starts its player over. Its player is not a `Player`, and it goes when the dialog closes.
- The page behind must not scroll, and Chrome keeps no place on such a page. So whatever changes a page while it may be open goes through `holdStill`, and asks `seenNow` and `hasAnchoring` in place of `elementFromPoint` and `overflow-anchor`.
- The open viewer has an entry of its own in the history, with the address of the page and `isViewer` in its state. So Back closes the viewer and leaves the page alone. Close it only through `closeViewer`, which goes back too, and keep `history.state` when you replace an entry. An entry whose viewer is gone (Forward, or a reload) sends the user back to the page before it.
- A tab with an open viewer does not reload by itself.
- `sendAttachmentIn` answers ranges for a sound or video that the user attached, or Safari would not play it, and still sends it as a download to a tab.

### HTML files

An HTML file is checked and copied like a picture (`html` in `pictures.ts`), but its scripts run, on the origin of the pages. So it opens at an address of its own (`shown.ts`), and these rules hold there:

- The policy is on the response, because the file opens as a tab: a `sandbox` without `allow-same-origin`. Only `sendHtmlIn` sends one to run, and every other route sends it as a download.
- A script can read its own address, the referrer and its opener. So the address holds no token, and the link has `noopener noreferrer`. Without `noreferrer` the pages would tell it their address, because their policy is `same-origin`.
- The boundary is the token and the origin, not the network. The policy stops what the file would load and its requests (`default-src 'none'`, `form-action 'none'`), but no policy stops WebRTC, a preconnect in WebKit or a file that leads its own tab elsewhere, a device in the network of the user included. So a file can send out what it knows: its own content and address, and what the user types into it.
- In WebKit a script that never rests also blocks the page that opened the file.

### Scripts

Edit the browser files in `web/`. A page draws from the root with React through `web/shared/render.tsx`. Briefs start in `web/ea/main.tsx`. The pages draw TSX and share components in `web/shared/` and `web/shell/`. Keyed lists keep the field the user is typing in across a push.

`build.ts` builds the HTML inputs in `entries` of `installed.ts`. Keep each at the depth of its served URL, with relative links so the token and tenant survive. Use `shell/root.ts` for requests from shared code. Load all scripts up front. The server only serves hashed JS and CSS from the current and preceding builds. Keep the shared style before the page style and preserve native `light-dark()` for manual themes. When adding a shared module outside `web/` or a package for the browser, include it in `buildId` and the staged install.

On a Mac in a development checkout, `node --watch-path=agent-pages agent-pages/build.ts` rebuilds after edits. Give the development server its own home and port.

For pictures run `PICTURES=/path/to/set node --test tests/page-pictures.ts` with Chrome and WebKit installed. Set `COMPARE_WITH` to a previous set for a comparison. Keep both folders outside the repository.

### Tenants, the token and `/`

All pages share one server, one token and `~/.cache/grill-page/`. Each session and desk belongs to a tenant, the main checkout of the repository its agent ran in (`tenant.ts`), and keeps the tenant of its first push. The server strips `t/<tenant>/` after the token before it routes, so a page's relative URLs keep its tenant. A page lists only what `Request.tenant` owns, and builds each link to an item from `Site.root` and that item's own tenant. What an older version saved without a tenant has the key `no-tenant`.

No page shows several tenants together but `/` and the tab "Later". The page "Notebook" is the same in every tenant. An address without a tenant is for the commands of an agent, the stream and the shared files. Asked for a page, it sets the cookie and answers with a page that leads to `/`, because old links and bookmarks lead there. It is no redirect, which would lose the `SameSite=Strict` cookie after a click on another website.

The server listens on every network, so a route that takes a file path to read goes in the page's `localOnly`.

Two paths are outside the token, both for `GET` only. `/shown/<key>/<id>/<name>` opens one HTML file of a desk or session and nothing else. The key is an HMAC of the other two parts, made with the token, so nobody can guess it or make one for another file, and only the view of the brief or grill that shows the file names it. It sets and reads no cookie.

The other is `/`: `start.ts` lists there what each page's `openItems()` returns, only for a browser whose cookie shows that it opened a page with the token before, and answers any other request like an unknown path. That cookie must open nothing else, so every other route keeps needing the token. The first link of the bar on each page leads there.

## Browser tests

A change to focus, the caret, scrolling, or what a page does when a request fails, hangs or loses its reply gets a case in the `tests/agent-pages-browser-<area>.test.ts` file that covers it, in place of a harness of its own; `tests/page-harness.ts` has real keys and clicks, several devices, those network faults, and the helpers that more than one of these files uses. Give each case its own `startPages`, and wait for a state with `until` or `fault().hit()`.

## Reloads and settings

The server tells open tabs of changed page files with the next keepalive or stream, but not while its own code differs from the checkout: such files can need the server that replaces it. A tab then reloads by itself, or shows "Update available" and leaves the reload to the user if the caret is in a text field or a file picker is open at that moment, or `isDirty` says that a reload would lose something.

`settings.html` is no `Page`: the server sends it at `settings`, the gear in the header that `web/shell/Header.view.tsx` draws leads to it, and it has no tab. `settings.mjs` reads and writes what it sets, which each browser keeps in `localStorage`. The page has one group for each reach: this repository, all repositories, this browser. Only the heading of a group says how far its settings reach, so a new setting goes into the group that is true for it and does not repeat that. Seven choices count on every device, so the server keeps them: Tickets, Slack, how many tasks may be in work at once and the yes for each vendor, each for one tenant (`linear.json`, `slack.json`, `builders.json` and `vendors.json`), what reads Slack, for all tenants (`slack-reader.json`), whether uses are counted (`telemetry.json`), and whether the server also ends the old session of an EA that the user started, for all desks (`~/.cache/grill-page/close-old.json`). It leaves such a session alone unless the log surely has nothing from the user since the handover: `isOfUser` in `ea/memory.ts` counts every entry as his that Claude Code does not mark as its own.

## Notifications

Each open Briefs, Grills, Slack, Later or Notebook page tells the user of the news of every tenant. The settings and `/` have no stream, so they tell of nothing. A route that has news calls `Tabs.notify()`, whose `Notice` reaches each tab through the stream, and `connectEvents` passes it to `notifyOnce` of `web/shared/notifications.ts`. That shows it in one tab of the browser, whichever takes the lock for its `id` first, and in none when a tab says that the user sees it there. So the other tabs wait a second. The only tab does not, because its news would be lost if it left its page meanwhile. Blocked agents come the same way from `web/shell/blocked.ts`. The page of a brief also finds new items and replies by itself when it loads the brief, because a notice that is sent while it has no connection is lost: it makes the same `id` as the server, so change both together. A later brief can replace the one that brought the news before the page loads it, so the view names that one as `newsIn`.

## Blocked and working agents

`attention.ts` keeps the list of blocked agents and counts the working ones of each tenant, which with the tasks in progress of its newest brief (`Page.doing`) decide the ring of its circle. A change of work reloads every open page, so it is told only for a tenant that a page lists, and at most every 3 seconds.

It runs one `hc events --json` while a tab is open and for 20 seconds after the last one or after a look at `/`, which waits at most a second for the first list, and `claude/hooks/agent-pages-attention.sh` adds the command that a Claude Code session asks about through `api/attention`, which takes a POST from this machine only.

The same list says which terminals are live. The server adds an `address` to a session only while its terminal is one of them, so an `address` means that the session ran when Herdr last answered, and a phone offers to copy it. The start or end of a terminal goes through `tellLive()` of each page, only to the tabs that show the session and at most every 3 seconds, because each telling loads the brief or grill again.

`web/shell/Banner.view.tsx` draws the banner on each page, for the agents that `api/attention` marks with `isHere`, and notifies of all of them. A command can hold a secret, so its text stays behind the token: `/` shows only counts, one for each tenant that it lists and one for all other agents, and a notification leaves it out. A block comes without a folder, which `hc get` tells a moment later. The banner and the counts do not wait for it, but the notification does while the alert has `isLocating`: until `hc` answers or fails, and at most 3 seconds. The server ends that wait, so any tab that is open then notifies, also one that opened meanwhile. A request to focus a pane names only the id of an alert.

## Conversations

A message can carry a value that an open page of an older version does not know, and `web/ea/conversation-types.ts` cannot draw a mode without a label. So `conversationsOf` sends a new mode as a field of its own, as it does with `isPlan`.

A question (the mode `ask`) starts no work, so whatever derives work from messages has to leave it out: `isNew` is false for it, `isIdea` skips it, and its id `question-<n>` is in `questions` of `conversationsOf` and not in `offBrief`, whose cards `ea-page next` asks the EA to take up. One that an EA folds into a card, or makes a card of, shows there. Which answers he read is in `localStorage`, so each browser folds them for itself.

## Starting and ending an EA (`src/launching/`)

`src/launching/` starts an EA in Herdr when a message or submitted answers find none open on their desk (an idea saved for later starts none), and ends one that it started after 24 quiet hours. Each terminal from which an agent waits or writes on a desk is a file in `~/.cache/grill-page/panes/<desk id>/`, and an agent in any of them counts as an open EA for a day after its last act there, or for as long as it works or asks.

The rest of the pages calls it through `ea/launch.ts`, whose `Launcher` does one thing at a time for each desk. `state.ts` has the states of an EA with what a request for a start does in each, `starting.ts` looks and starts, `closing.ts` ends a quiet EA. What the launcher asks of Herdr goes through the port in `src/herdr/`, which tells a terminal that is gone (null) from one that Herdr does not tell of (undefined).

Three rules hold there:

- Nothing starts while the state is unknown, so an unclear answer of `hc` counts as "maybe open".
- The arguments of `hc run` hold only values that the server made, never text of the user.
- Trust in `~/.claude.json` is read and never written.

Herdr's unique name `ea-<desk id>` is what keeps a second server from starting a second EA. `EA_QUIET_SECONDS` shortens the day for a trial. A tenant without a desk has the page `ea/new-<tenant key>/`, whose first message makes the desk.

## Memory of an EA (`ea/memory.ts`)

`ea/memory.ts` reads how full the memory of a desk's EA is. `ea-page wait` writes the process and the terminal of the agent that waits to `~/.cache/grill-page/eas/<desk id>.json`, Claude Code names the session of that process in `~/.claude/sessions/`, and the log of that session holds the sizes. The log is private text, so only numbers, a yes or a no leave that file, and a session that cannot be found gives no number instead of an old one.

The page also shows none while the terminal that waited last is not the one whose state it tells and the last one that worked on the desk, because a new EA can start before the one before it ends.

## Handover (`src/handover/`)

`src/handover/` hands the desk of an EA with 250,000 tokens or more in its memory to a fresh one (`EA_HANDOVER_TOKENS` sets another limit for a trial). `stages.ts` has the table of its stages, `record.ts` its files, `place.ts` what an agent may do on the desk, `desk.ts` what the commands do, and `texts.ts` what agents read. For the launcher, `moves.ts` decides the next step of an offer, `driver.ts` does it and ends old EAs, and `news.ts` tells the page. The rest of the pages calls it through `ea/handover.ts`. `Launcher.tendHandovers()` in `ea/launch.ts` moves it on every 30 seconds, from the files in the desk alone.

Three rules hold there:

- Handover `h` ends in one file, `handover.<h>.outcome`, which `settle()` puts in place with a link that fails when the file exists: from `taken` on the desk is that of the fresh EA, and before that it is that of the old one.
- While an offer has no outcome, nobody acts on the desk, so a new command or route that lets an agent write there asks `refusalFor()` first.
- An unknown memory, process, terminal or answer of `hc` starts nothing and ends nothing, and while a file of a handover cannot be read, nobody has the desk.

An offer that no fresh EA takes within an hour of its last step is called off (`OFFER_MS`), whatever Herdr says: the old EA has the desk again, and another EA starts when the old one is gone. Only such a deadline gives the desk back while Herdr is silent. That is safe because the fresh EA is known by what it carries, never by what the server learned of its terminal: `EA_HANDOVER` names the desk, `h` and its process, which nothing that it starts can match, and once `h` is called off, whoever carries it is out for good.

The label `ea.handover` of a terminal tells the EA after handover `h` from the one before it.

## Helpers (`src/helpers/`)

`ea-helper` starts Claude, GPT (in Pi) or Gemini (in `agy`) without a terminal, waits, and prints one form of record for all three. `table.ts` holds who does what, in the order that the user approved, so a change of it needs his word. It asks no terminal host and no server.

These rules hold there:

- **No yes, no start.** Files of a repository go to OpenAI or Google only with the yes of the user for that tenant and vendor (`consent.ts`, in `~/.cache/grill-page/vendors.json`). The settings show each yes and can only take it back: the time of that stays in `takenBack`, and `allow` refuses a submission from before it, or an EA could store the old yes again. Each `pick` reads the file, so a run that waits for a place or goes on with `--resume` is refused too. `takePlace` reads it again under `withHelpersLock`, because the user can take the yes back while a plan is looked up, and each write of the file holds that lock. `run.ts` reads it a last time directly before the start, because Git and the prompt come after the place is taken. A refused run starts nothing, and a helper that works already goes on. `--as` passes the order of the table and the 15%, and never the yes. `--cwd` has to be in the repository of the desk, or a yes for one would open another.
- **A helper that does not build only reads.** Pi gets four reading tools, which can still read every file of the user. `agy` gets his deny list and more, and without that list it does not start, because `--settings` replaces the saved one. Claude keeps his settings, and nobody is there to answer an `ask` rule, so it refuses.
- **A build in Pi has no guard**, by decision of the user. GPT can then also write files and run commands, with his own Pi settings as they are, his shell prefix included, and it can read every file of his. His `deny` rules for Claude do not hold there. Only the prompt tells it to push, merge and post nothing, so read what it did before you rely on it.
- **What is left of a plan comes from OpenUsage** (`plans.ts`, with the reader of the usage bars), which keeps old numbers, so one from over an hour ago counts as unknown. `agy` then says it itself. An unknown limit ranks after the known ones. Open no file with a credential for it.
- **Only an answer in the form that was asked for is `done`.** `agy` ends a refused step with exit 0 and `SUCCESS`, and a failed `claude -p` says `subtype: "success"`, so `harness.ts` reads the other fields. The commits in a record come from git.

`agy` starts in a folder of its own, so that the `AGENTS.md` of the repository stays out of its prompt. It can list a folder only with a command, and those are refused, so `files.txt` in that folder names the files of the repository.

`run` writes its record also when a signal stops it, so only what `restore` gets in `run.ts` can be interrupted.

When a helper ends, `offspring.ts` ends what it started, a server that others use by then included. Claude Code gives each command a process group of its own, and what runs on there has no parent that tells whose it is. So `CLAUDE_CODE_SHELL` names a script that writes down its group and becomes the real shell, and a mark in the environment finds the rest. macOS hides the environment of its own programs, so one of those that leaves its group outside that shell, such as `sleep` from a hook, can stay. Pi does not use that shell, so in a build only the mark and a living parent find what its commands leave: a server in Node ends, and a lone `sleep` in the background can stay. Kill nothing that neither of the two nor a living parent ties to the helper.

Each run is a file in `<desk>/helpers/`. Without a record it holds one of the three places on its plan, counted over all desks, while its command or its helper lives and its time is not over. So a killed command frees no place early, and a handover (`offer`) and the end of an EA (`close`) wait for the helper.

`tests/fake-helpers.ts` stands in for the four programs and prints what the real ones printed. After a change to `harness.ts` or `plans.ts`, also make a real run in a scratch repository with a scratch `AGENT_PAGES_HOME`, because a fake accepts every argument.

## Work in parallel (`ea/parallel.ts`)

The switch at the top of a brief is `parallel.json` in the desk, which only a page sets. `parallel.told.json` holds what a `wait` told the EA of the desk, so `ea-page wait` prints only a change that lasts, and an EA that starts later learns the choice from `ea-page next`. When `next` says that it is on, it leaves `parallel.said.json`, so that the EA also hears when it goes off. An EA that is asked to hand over hears nothing of it, because it may start nothing more, and the fresh one does.

Off is the same as never pressed: the EA chooses how many tasks run side by side, and `next` lists every ready one. On, `next` fills up to the number that the settings hold for the tenant (`buildersOf` in `src/helpers/builders.ts`, 3 at first). It counts the tasks of one brief, and `ea-helper run` does not look at it. The highest number is what the plans that build have places for. A task in work that has `waitsOn` has no helper and takes no place, and neither does one on which helpers work and none of them builds. The server sees only helpers of `ea-helper`, not a subagent of the EA: a task on which one only reviews takes a place, and a task on which one builds takes none while `ea-helper` only reads there, so `next` then names one too many. The server cannot see what a task needs an approval for, so each text for the EA says that the switch approves no task. It approves only a worktree for each task that is approved already.

## Later (`ea/later.ts`)

`later.json` in the desk holds the items that the user put off, which only a page sets, each with its words and the time. A mark counts while the item asks the same (`asksSame`): it rests while the item is off the brief, and a push with other words deletes it, so that the old words cannot hide an item later. A put-off item waits on nobody, so each count of what waits has to leave it out: `waitingIn` on the server, `waiting` in `answer.mjs` on the page, and `undecidedIn` for `ea-page next`, which counts differently on purpose. The status that the agent wrote can still say "waiting on you", and `statusShown` corrects it.

It approves nothing. The server puts off only an item without an answer, so an approval that was sent stays in force until the user clears it, and the page saves what he cleared first. Submit deletes the mark of what it sends, except of an action with only a note, and does so before it stores the submission, because a `wait` in another process can claim that at once. The EA hears of it from `next` and beside a submission, and no `wait` ends for it, because it changes nothing that the EA has to do now.

On the page an item changes its place only in `putOff()` or while the user is not in it (`isAside`), so that another device takes no text field from under his caret. An answer that he gives while the press is on its way is his newer word: `putOff()` then takes the mark back, and no view moves a pick that he made in its place.

The tab "Later" (`later/`) shows in every tenant and always has the same list, which `putOffItems` reads from all desks: a push to a new desk of a tenant would otherwise leave what he put off on the older one without a way to it. Such a row says "older brief". The tab adds to no count of what waits, so `waiting()` stays 0. A damaged file on one desk must not break the tabs or the circles, which every page asks for: so whatever reads several desks for them does it in `unlessDamaged`. The tab hears of a change only through `linksChanged()`, so whatever sets or ends a mark has to call that. A row names its item in `?later=`, and the brief opens the part "Later" at it.

## Notebook (`notebook/`, `src/notebook/vault.ts`)

The page "Notebook" reads the notebook at `$AI_NOTEBOOK_PATH` and writes nothing. These rules hold there:

- Every path of a request goes through `Vault.#find`, which follows the links of the file system before it compares, so nothing outside the notebook, hidden in it, in its folder `_bulk`, or of a type that is not in `OPENS` leaves the server.
- Without an absolute path in `$AI_NOTEBOOK_PATH` that exists, every route gives 404. A relative one would read the folder in which an agent started the server.
- What cannot be read gets the same 404 as a path to nothing, because the error of the file system holds the full path.
- A note is untrusted. Its file goes out as JSON and is drawn as text and elements that `noteBlocks` of `message.mjs` makes. A picture is a link, because loading one tells its server who reads, and a link to a file gets an address only when the server found the file.
- Only `noteBlocks` reads headings, tables, quotes and links between files. `blocks` leaves those marks in a message of an agent.
- `noteBlocks` stops at `MAX_DEPTH` quotes and lists in each other and leaves the marks in a text over `MAX_FORMATTED`, and the note has an error boundary of its own, so a hostile note leaves the list.
- The index of names and times is made again at most every 10 seconds, when a request needs it, and leaves out `_bulk`.
- The folder `_bulk` at the top does not exist for this page, because it holds raw captures and whoever has the secret address can read what the page shows. It is in no list, a link or picture that leads there is dead, and a request for it, in any spelling or through a link of the file system, gets the same 404 as a path to nothing. The pages of a desk read their own files in `_bulk` and do not go through `Vault`.

## Stars (`ea/stars.ts`)

The stars on the cards of a brief are the ids in `stars.json` of the desk, which only a page sets. They follow the pattern of the switch above: `stars.told.json` holds what a `wait` told, `stars.said.json` what `next` named since, and an EA that is asked to hand over hears nothing. A `wait` holds a change back until the stars rest for 3 seconds, so that several quick taps reach the EA as one. A star that rests is not told until a brief brings its card back.

The page moves starred cards to the top of the list and `next` puts their tasks and requests first, followed by the tasks that those need, and both keep the order of the agent inside each group. A star never changes which tasks are ready. It belongs to one id: it rests while the card is done or off the brief, and a fold leaves it behind, because otherwise an agent could star a card with `ea-page fold`.

## Who waits in Slack (`slack/`)

The user turns this on for each tenant in its settings, and it is off at first. The tab shows only in a tenant that has it on. They all show the same list: `slack/server.ts` holds one `Inbox` for the server, with the last good list in memory, and fills it once for each press of "Check now", in whichever tenant. So two tenants never cause two looks at once. What reads Slack is one choice for all of them, because they share the list: `look()` in `slack/reader.ts` with Claude's own connector, which is picked at first, or `lookWithApp()` with the user's own app. Nothing switches by itself, and the page says which of the two made the list.

When one of several tenants turns it off, only its tab goes. When the last one does, the look ends, and the list, the proven id and the key of the app are forgotten. A tenant that the pages no longer list does not count as on, because nobody could turn it off there. No event tells that a tenant left the pages, so while there is a look or a list, the `Inbox` checks every 10 seconds which tenants have it on: it tells the open tabs of a change, and when none is left, it forgets as above. `slack.json` once held one switch for all tenants (`{"on":true}`): it names no tenant, so it turns none on, and the next choice drops it.

The same thread waits in every tenant that has Slack on, so `waiting()` stays 0: a number on each circle would look like several threads.

In a look through the connector, the model makes four searches, then reads the threads that code picked from their hits. Code reads sender, channel, time, link and who wrote last from the raw answers of Slack. The model adds only whether a thread waits, and a line about it.

`src/slack/` does the work behind `slack/reader.ts` and `slack/api.ts`. `slack.ts` in it is the port that a test replaces, the only file that starts the process or sends a request. `claude.ts` holds the talk with the model, `reader.ts` the steps of a look, `answers.ts` reads what Slack answered, `app.ts` keeps the key and its state, and `problem.ts` says what an answer means for the key. A look with the app is `app-reader.ts`, with `searches.ts` and `conversations.ts` for what Slack gives, `content.ts` for what a message says, `nameless.ts` for what the model may see of it, and `judge.ts` for the talk with the model.

Six rules hold there:

- "Nothing waits" needs a whole look for the right person: each search made with the exact input and answered in the known form, no further page, and each picked thread read to its end. The model answers in good form even when it had no Slack or a call was refused, so its answer proves nothing. A doubt about a search is a `Fault`, and one about a thread makes it `unread`.
- The user id in the searches comes from the model, so Slack has to prove it. The search `from:me` in his direct messages names nobody, and Slack itself knows who `me` is: the sender of its hits is the user. Another id in the other searches is a `Fault`. The server keeps a proven id in memory until no tenant has Slack on, for a week without a direct message of his own. While nothing proved the id, `isProven` is false and the page says that somebody can wait who is not listed.
- The process gets the two tools that read, and the server checks that before its first message. When the connector gets a new tool, each look stops with `changed` until you add the tool to `DENIED` of `src/slack/claude.ts`.
- The arguments and the environment of the process hold only values that the server made.
- Text from Slack stays in memory: the raw answers for one look, the list until the next one. A file, a log line, another route and `/` get none of it.
- Every way out of a look ends the process with `SIGKILL`, a signal to the server and an uncaught exception included, because one that hangs ignores the end of its input. Only a `SIGKILL` of the server itself can leave one that hangs.

### Work on a thread

On a thread of the list the user starts new work in a repository, or links the thread to an open card (`web/slack/start.tsx`). Both are messages with a `thread`, which `sendThread` in `ea/server.ts` stores on the newest desk of that repository. `threadLinks` of `ea/conversation.ts` reads the links back from the messages of the user, so a link follows a fold, and a brief has no field for it that an agent could drop. A message with `unlinked` takes a link back.

- The page sends the `ref` of a thread, his words, the mode and where it goes. `findThread` in `slack/server.ts` takes the thread from the server's own list, and `threadRef` builds the id and the address from its numbers. Nothing else of Slack may reach a message, and the message route of a brief takes no thread from the page.
- The address of a Slack message in his words links its thread to the card of that message, also while Slack is off, because nothing asks Slack. `threadIn` in `slack/thread.ts` reads it. Only a message that a page sent makes such a link (`linksPasted`), never what an agent wrote or sent, nor a line that he quotes with `>` or an address in code. Where `sendThread` would refuse the thread, and with the addresses of two messages, his message goes without a link, because his words must not get lost over it. A saved idea gets its link when it starts.
- A thread starts only while no card holds it, in any repository. A card holds it while it is open on the newest brief of its repository. The server checks this at the start alone: when an EA opens a finished card again, or pushes on an older desk, two open cards can have the thread, and the list shows the one that holds it and was linked last.
- A card on an older desk holds nothing, because nobody may ever finish it, but the list calls it "In an older brief" and not "Earlier work": two EAs of one repository each have a desk, so that one can still be at work. "Unlink" there starts no EA.
- A link to the card of a ticket draft goes through `isIdea` like any message: only the mode `build` starts the idea. When the draft goes, the idea is back under "Saved for later", and the thread is free.
- `sendThread` looks for the key of a message on all desks of the repository before it judges anything else, so a page whose reply was lost learns that its message arrived.
- While the newest brief of a repository, or a submission beside it, cannot be read, a thread can be in work there without a sign. So nothing starts in any repository until the file is repaired, and the page names it.
- Direct messages outside of threads go on for ever, so their `ref` names the last message, and a newer one can start other work.
- The text of a thread authorizes nothing: `howToStart` in `ea/server.ts` and the `ea-page` skill both say so, as for a ticket. The EA reads the thread with the Slack access of its own session.

### Tests of the reader

In a test, `AGENT_PAGES_CLAUDE` names the program (`tests/fake-claude.ts`), which speaks the lines of Claude Code over an invented workspace. The harness puts a `claude` that does nothing on the `PATH`, so no test reaches the real one. `startPages` ends whatever a server leaves behind, so a test for a leaked process starts its server by itself.

### The user's own Slack app (`slack/api.ts`)

`slack/api.ts` holds the key of the user's own Slack app and checks it, and the settings show the result under all repositories, because one key serves them all, but only while Slack is on for the repository that they were opened from. The key can do whatever the app was ever approved for, so these rules hold it to reading:

- `slack/api.ts` is the only file that knows the address of Slack and the name of the key, and gives both to `src/slack/app.ts`. `ask()` there refuses each method that is not in `src/slack/methods.ts` before it opens a connection, and follows no redirect. A method that writes or marks as read never goes in there. `ALLOWED` in `tests/fake-slack.ts` names them a second time on purpose.
- `bin/secret SLACK_USER_TOKEN` reads the key from `Agents/dotfiles` through the service account, with no prompt. Only a press reads it, of the button in the settings or of "Check now" while the app is picked, never a start, a page that loads, the choice itself or a timer.
- The `deny` rules for this name in `claude/settings.json` keep a Claude agent from fetching the key in the usual ways. They match the text of a command, so a script or a loop over names gets past them, and Pi and `agy` have no such rule. A new way to fetch a secret needs its own rule there.
- One read runs at a time, for 10 seconds at most.
- The key stays in one private field while it works, until the server ends or Slack is off in every repository. The settings say when it was read, because a check asks Slack about that key and not about the one in 1Password now. A key that Slack refuses, in a check or in the middle of a look, is dropped, and `keyProblem` of the look tells the page, because the next press has to find a new one in its place. No answer, a pause or a fault of Slack itself is no refusal.
- A key that does not begin with `xoxp-` never reaches Slack. The log gets only the kind of a fault and the status.

With the app, code makes the searches and reads the conversations, so every fact is a field of Slack, and one `claude` process says only which conversations wait. These rules hold there:

- "Nothing waits" needs the same whole look as above. A cursor, `page_limit_reached`, `has_more`, any warning, a full page of hits without a cursor field, or a hit in another form makes the list one that can have more. A thread is `unread` unless its pages go from its first message to its end, hold the message that the search found, and all name that thread. It is read without `oldest`, because its request or his answer can be older than 7 days. One with more than 500 messages is `unread`.
- A hit does not say what hangs on its message, or whether an app sent it. So each direct conversation is read too, with one request for its newest 100 messages of the 7 days, also one that he answered last as the searches tell. It is `unread` unless that page reaches back to his last answer or to the start of the 7 days, and holds each newer message that a search found. Replies in a thread are not in that page, so a thread there whose last reply no search found makes the conversation `unread` too. A conversation in which the searches found only him is read too, because a search can miss a message. It is in no list when nobody else wrote there.
- A direct message that he answered in its thread is not open in the conversation around it. `tell` in `app-reader.ts` takes that from the thread, which the same look reads as a conversation of its own. When that thread was not read, the message stays open.
- `content.ts` gives the text of a message and of what hangs on it, and says whether that is all. It is turned around on purpose: a message is whole only when each part has a form that the code names and gives to the model, and each other field is named as one that holds nothing for a reader, or is empty, 0 or false. So a form, a field or a kind of message (`subtype`) that is new makes the message not whole, a number or a switch included, because it can say that Slack left something out. Name a field there only when you know that it says nothing to a person. The fields of ordinary messages were checked against real ones, by their names alone.
- Only what he typed counts as his answer. `isAnswerOf` in `content.ts` says so by the kind, by the `client_msg_id` that his own Slack gives, and by the fields that mark an app or an agent, because Slack also puts his id into what it writes itself and into what an app sends in his name. Ask it wherever "he answered" is decided from a message. The model never gets such a message as one from ME, and one after his last answer leaves the conversation `unread` unless the model says that it waits. The connector names no such mark, so there the sender alone decides.
- `isNotice` names the plain notices of Slack: who came or went, and a new topic, purpose or name. They are left out, so they ask nothing and answer nothing. One with any other field is read like a message.
- When somebody changed a message after he had answered below it, his answer can be to other words. Neither that answer nor the model can then say that the conversation does not wait.
- When a part that is not whole came after his last answer, the model can say that the conversation waits, but not that it does not. The pictures in the preview of a link are left out on purpose, because they belong to the page behind the link, which the model does not get either, but it gets the title and the description of such a picture. A button in such a preview counts as not read.
- An app can send a text that says less than its blocks. So the blocks go to the model beside the text, unless both say the same.
- A 429 makes all requests of the look wait for `Retry-After` when that ends within the 65 seconds that Slack gets. If not, a search gives no list, a conversation stays `unread`, and no look with the app begins before the pause is over. A name is not worth a wait, so it becomes "Somebody". Four searches count toward ten in a minute, so a look with the app can begin once a minute.
- The judge gets no tool and no connector: `--tools ""`, `--restricted` and `--strict-mcp-config` without a config. `judge.ts` checks that before it sends any text, and again at the start of the turn, where a late connector would show. Any tool but the one for the answer ends the process.
- `forModel` puts ME and letters in the place of people and takes the ids and addresses out of the text. Words must not get lost there, because they can hold the request, so what looks like an ordinary word stays: names that somebody typed, a bare domain without `www.`, a path or a query, one with capitals or letters that are not plain, a single word with a path (`intranet/orders`), and an unknown id that has no digit or fewer than 9 signs. Of the label of a link only an address in it goes. A conversation that he answered last is not sent, and one that is too long to send since his last message is `unread`.
- A model that fails costs only its answers: the conversations are there as `unread`, and `unjudged` says why.

In a test, `AGENT_PAGES_SLACK_URL` names a fake Slack and `AGENT_PAGES_SLACK_SECRET` the program that prints its key (`tests/fake-slack.ts`): with that address set, the real key is never fetched.

## Linear tickets (`src/linear/`)

`src/linear/` reads the open Linear tickets of the user for each tenant that has it on in `~/.cache/grill-page/linear.json`, and `web/ea/Tickets.tsx` lists them on a brief. It only reads. The same read brings the state of the tickets that the briefs name (`tickets` of a workstream), whoever they belong to. `ea/ticket-state.mjs` says when work and ticket disagree, and the page asks it, so a new brief needs no new read. When Linear refuses the query with the named tickets, the server asks once more without them, so that the list goes on.

`linear.ts` in it keeps what was read and decides when to ask again, `problem.ts` has the table of what ends a problem, `api.ts` is the only file that holds the key and calls Linear, `tickets.ts` has the queries and reads the answers, and `choices.ts` is the file `linear.json`. The rest of the pages calls it through `agent-pages/linear.ts`.

`src/secret/secret.ts` runs the program that prints a key, for Linear and for Slack. It keeps no key and never tries again. The program ends with `SIGKILL` after 10 seconds, when its caller stops, and when a signal or an uncaught exception ends the server (`src/child.ts`). `Programs` in it is the port that a test replaces.

Four rules hold there:

- The view of a brief never waits for Linear: the page asks for the tickets in a request of its own, which the server answers from memory, and hears through its stream when there is more.
- The server asks Linear only when a page asks and what it has is old, or once when the EA handles a submission that approves an update or a new ticket, so there is no timer, and while every tenant has it off it reads no key by itself.
- The key of `bin/secret LINEAR_READ_KEY` stays in one private field, and since an error of `fetch` or `execFile` can quote it, such an error is dropped where it happens and only the kind of the fault and the status go to the log.
- The text of a ticket comes from other people, so it is shown as text and never goes into an argument or a launch. A page that starts a ticket sends only its number: `findTicket` in `ea/server.ts` takes it from the server's own list for that tenant, and `ticketRef` cuts the title off the address before an agent gets it.

### Approving an update

A question of a brief can carry a `draft`: a comment for a ticket and its new state. The server only stores what the user approves, and the EA posts it with the `linear` command. Nothing may reach Linear that he did not approve word for word, so these hold:

- `optionsFor` in `ea/brief.ts` words the options and `approvalOf` reads the picks. A brief that sends its own options is refused.
- Submit sends in `approves` each comment as the page shows it, and the server refuses it when its own text differs by one character. So neither a second device nor an old page approves unseen text.
- All of the stored text is in sight. The page shows a comment as it is written (`asWritten` in `web/ea/asWritten.tsx`), before and after he approves it, and never draws it as Markdown. `hasHidden` finds the characters that do not show: a brief with one is refused, and so is Submit, where the page offers to remove them from his edit. Only the end of the text is cut, as `linear` does too.
- `approvalIn` in `src/answers/approvals.ts` is the one way out to a file. It gives the text only while the approval stands: not after the user opened his answer again, a changed brief, a later answer or `--handled`. A blank draft that stays on the desk after he clears a sent approval is what ends it. `ea-page approved` deletes the files of an earlier run before its own checks, unless a create took the approval: that create still reads them. One run at a time works on an approval (`withLock`). A missing package stops the command before that and leaves them, so the EA posts only in one command with `ea-page approved … &&`.
- A name or a title from a draft reaches the `linear` command only through `argsFile`, a shell array that `ea-page approved` quotes, so no agent has to quote it by hand. The agent does paste the printed paths between single quotes, so a folder whose path would break there is refused before an approval is taken. The command itself stays in sight of whoever approves commands.
- An edit alone is no answer to a draft, unlike to `action.message`, and another ticket makes it another item (`isSameItem`).

### Making a ticket from an idea

An idea under "Saved for later" has the button "Make a ticket", with one list for the place and the text. It sends a message in the mode `ticket` with a `place`, and for Linear the EA answers with a second kind of `draft`: a new ticket. The rules of an update hold for it too, and these come on top:

- The title, team, state, person and text are one text (`writeTicket` in `new-ticket.mjs`), which the page edits in parts. So whatever compares, keeps or approves an edit has all of the ticket, and a new field of a ticket belongs in that text.
- One idea makes one request. `sendMessage` gives back the open request to a second tap or device, whatever its key, size and place, and a brief with a second ticket for the workstream is refused.
- Nothing stores where an idea is. `conversationsOf` lists it as long as none of his messages started it (`isIdea`), and no brief had it as `done` without a draft, or with a task that had begun (`started` in `ea/history.ts`), which is how an idea starts that he asks for in his own words. What was folded into a card does not count. So it is back by itself after "Don't create", a dropped draft or an EA that ended. While no card shows what he wrote about the draft, the list does (`words`).
- `linear issue create` takes no id, so a second run makes a second ticket. `ea-page approved … --create` therefore takes an approval once (`takeApproval`), after both files for the command are written, because an approval that is used up without them costs the user a second question. A later approval for the same workstream counts as taken too until the first submission is handled, and after that while the question has the same words (`takenBefore`). The refusal prints the query that finds the ticket. The server cannot tell whether the EA looked before it marked the submission as handled. Nor can it tell that two workstreams are about the same idea: a draft on another id, also one that the idea was folded into, allows a second create at once. Only the skill, which has the EA draft on the id of the idea, prevents that.
- One idea makes one ticket across both places too. `writeTicket` refuses while a create in Linear began for the idea, until the EA says with `--not-in-linear` that none came of it. `--here` answers only for the place. The server cannot check either word. `approvalIn` refuses a new Linear ticket while the idea has one on this Mac that is not canceled (`madeHere`), and an approval from before that ticket was made stays ended after it is canceled. While the notebook is not known and Tickets is not set to On this Mac, `approvalIn` cannot see the files and lets the create through.
- A finished card that only names a ticket is no work on it, so the ticket can still start from the list and no difference shows. Only the EA can tell such a card from small finished work, so it says so with `isTicketCard`, and the server guesses nothing. `ea-page brief` warns when a finished card lacks the field and nobody began its ticket on this Mac. For Linear it does not, because there the state waits for his approval also after finished work.
- The setting is only the default. A message keeps its own `place`, which a later change of the setting leaves alone, and `placesFor` in `ea/server.ts` says which places are on offer: this Mac wherever the notebook is known, and Linear while it is on or teams are picked. A page from before the choice sends no `place` and gets the default. Any other place is refused, because the default can be the one that needs no approval.
- `linear.json` stores `on` for each tenant with Linear and `isLocal` for each with tickets on this Mac. "Tickets" in the settings shows neither as None.

In a test, `AGENT_PAGES_LINEAR_URL` names a fake Linear and `AGENT_PAGES_LINEAR_SECRET` the program that prints its key (`tests/fake-linear.ts`): with that address set, `bin/secret` never runs.

### Tickets on this Mac (`local-tickets.ts`)

A ticket on this Mac is a file `MAC-<n>.json` in the notebook, in one folder for each tenant (`ticketFolder`). It is JSON in an artifact folder because the lint of the notebook reads links in Markdown, where the words of the user could fail it. `sendTickets` in `ea/server.ts` is the seam: it puts these tickets, each with `isLocal`, into one list with those of Linear, which are there only with Linear on. Each source has its own line for what is wrong, so a fault of one says nothing of the other, and stops no start of a ticket there. Nothing of the files is kept in memory, and a page asks again with each view, because the files can change under the server.

- The user closes one on the page with `api/close-ticket`, and Undo takes that back. `moveOnPage` writes through `moveTicket`, with a line in the history that names him. It refuses when the state is not the one that the page showed, and for Undo also when the closing is not the last move. The same press again gives the same answer, because its first reply can be lost. The page never presses by itself: after a lost reply it only asks `api/closing` what the ticket is now, and he presses again if nothing was saved. A repeat of its own could close a ticket that was opened again meanwhile. A press that closes a ticket which he closed in another way changes nothing and gets the way back of that closing.
- A closing of the user stands against the EA, which can have no news of it yet: `moveAsAgent` refuses another state without `--he-asked`, and takes a line. An agent adds a line with the state `same`, because the state that it knows can be from before his Undo. `pressOn` finds what he pressed by `was`, the state before, which only his entries have and Undo needs. The text of an entry proves nothing, because an agent can write the same one, and the state and the history can disagree after an edit by hand.
- `ea/closed-tickets.ts` tells the EA of it through `wait`, as `ea/stars.ts` does for a star. It finds the news in the histories, so the route notes nothing on a desk, and `tickets.told.json` holds the time of each press that the EA heard. A press rests for 3 seconds, and only a ticket whose work is open on the brief counts, or one whose closing the EA heard of. It starts no EA.
- The user approves none of them, so `ea-page make-ticket` and `move-ticket` write at once. They go through the server, which tells the pages.
- `makeTicket` takes a number with a link that fails when the name exists, so two agents on this Mac get two numbers, also from two servers. Two machines that share the notebook can still take the same one: Syncthing then sets one file aside as `MAC-<n>.sync-conflict-….json`, which the list names and nothing takes for a ticket. `last.txt` keeps the number of a deleted ticket from coming back, because briefs and messages still name the old one.
- One idea makes one ticket: `from` in the file names the desk and the idea, and a second try gets the ticket that is there, or a refusal while a damaged file or a conflict copy names the idea. Only the one server guarantees this, because `makeTicket` looks and then writes: two processes that call it at once can make two.
- The user and agents edit the files, so each is read through a schema, and one that does not fit hides only itself: the list names it, and `moveTicket` refuses to write over it. A move keeps the fields that the schema does not know, also inside the history.
- A message that starts one holds its `file` in place of a `url`, and only the server names that path.
- The files stay in the list whatever the setting is. `ofLinear` keeps their numbers, also those of deleted ones, out of the query to Linear, which could refuse it. A ticket of a Linear team with the key `MAC` whose number a file has or had is named and not listed, because a number leads to one ticket everywhere on the page. While the folder cannot be read, Linear is asked for no number of that form, but none is hidden either.
- The attachments of an idea are only paths into its desk, which git does not keep.

## Pull requests on cards

Only a repository enabled in waits.json asks for linked pull requests. The brief follows its own link and the stream announces results. Only src/pulls/pulls.ts runs gh, with a read-only query built from validated links and a clean environment. Keep private results behind the token and out of logs and the start page. Tests always supply AGENT_PAGES_GH.

The newest desk of each enabled repository also looks while an EA waits. Only open PRs by the active account on unfinished cards can wake it, including drafts. Require matching head and counts at least 55 seconds apart, with a pass or failure and nothing running. The server replaces news.json. Only wait records URL, commit and result in news.told.json inside tell, after checking the desk and handover. Wait skips results older than ten minutes. Next shows the latest result and the time of the look without claiming it. These two files hold derived data. A damaged one counts as empty, so a result can be repeated. Checks authorize nothing.

## Quiet work (`src/quiet/`)

The switch of the pull requests also turns this on. `Watch` in `watch.ts` takes a turn on that timer over the newest desk of each enabled repository. `logs.ts` reads the logs of Claude Code, `stalls.ts` has the rules as one pure function, and `news.ts` the files and the words. A stall is a helper or the EA whose log stops in the middle of a turn for 12 minutes, or a task in work while neither the logs nor the EA write anything for as long. The EA hears of it through `wait`, and the user 5 minutes later unless the EA answered. Where no EA is open he hears at once.

- It only tells. It never starts, stops or restarts an agent.
- A false alarm costs the user more than a late one, so whatever cannot be told raises nothing: an EA without a log, a damaged end, a brief that names a session in a terminal of its own, a desk that is offered. Silence counts only from the start of the server, the switch or the end of a sleep of the Mac. Two turns more than two minutes apart had a sleep between them.
- A log is private text. Only its time, the id of the helper and a yes or a no leave `logs.ts`, and no error from there is logged with its message.
- The form of a log is a detail of Claude Code that can change. When finished helpers begin to raise alarms, look at `ENDS` in `logs.ts` first.
- `news.json` and `news.told.json` hold this news beside that of the checks. A stall keeps its `key` for as long as it is the same one, so it is told once, also over a restart. Only what the EA writes on the desk after a `wait` told it is an answer.
- An EA that is asked to hand over hears this news, unlike the switch and the stars.
