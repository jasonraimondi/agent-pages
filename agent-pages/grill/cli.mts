import { runCli } from '../src/commands/cli.mts';

const USAGE = `usage:
  grill-page round <dir> <file> [--topic text] [--repo <path>]
      Show a round of questions in the session <dir>, starting the server if
      needed. While the session's latest round is still open, the questions
      are added to the bottom of it. It prints each address of the page, the
      one to give the user first. AGENT_PAGES_URL adds the base address of a
      reverse proxy.
      It warns about each field that the page ignores, and each file or line of
      a "context" that is not there.
      --repo resolves the session's tenant from <path> instead of the working directory.
  grill-page wait <dir> [--timeout seconds] [--replace]
      Print the round's answers as JSON once it is submitted (exit 0). A
      submitted round that no wait has printed yet comes before a newer one.
      "skipped": true marks a question left blank, which is still undecided.
      Exit 2 if the timeout passes first, 3 if the user aborted the round,
      4 if close ended it and no newer round exists. After exit 4,
      "notSubmitted" holds what the user entered on the page, and authorizes
      nothing. Refuses to start if another wait already runs on <dir>, unless
      --replace is given, which ends that wait with exit 143. Exit 1, with
      nothing taken, once Herdr no longer has the terminal of this wait.
  grill-page close <dir> [--note text]
      Close the latest round as answered in chat, and print as "notSubmitted"
      what the user entered on the page. A running wait prints the note and
      the same, and exits 4.
  grill-page done <dir> [--handoff file]
      Mark the session finished once its last round is answered and a wait
      has printed every submitted round. The page says so and links the
      handoff. A new round reopens the session.
  grill-page log <dir>
      Print every submitted or closed round as markdown: each question, the
      choice, notes, rejected options and the settled decisions.
  grill-page list [--open]
      Print one line per session of this tenant, the repository the command
      runs in: topic, latest round, URL and folder. With --open, only
      sessions whose latest round waits on the user.
  grill-page open <dir>
      Open the session's page in the browser.
  grill-page stop
      Stop the server, which ea-page shares.
  grill-page serve
      Run the server in the foreground; round and open start it for you.`;

await runCli('grill-page', USAGE, async () => (await import('../src/commands/grill.mts')).commands);
