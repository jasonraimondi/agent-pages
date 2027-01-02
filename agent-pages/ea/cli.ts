import { SAME, STATES } from '../local-tickets.ts';
import { runCli } from '../src/commands/cli.ts';

const USAGE = `usage:
  ea-page next [<dir>]
      Print what to do on the desk <dir> (or the newest desk of this tenant
      when <dir> is omitted), most urgent first, from its files alone: "do"
      lines for you, "wait" for what is open for the user or blocked, "note"
      for the rest.
  ea-page brief <dir> <file> [--handled N[,N...]] [--base N] [--repo <path>]
      Show the brief in <file> as the current brief of the desk <dir>,
      starting the server if needed. A new brief replaces the last one, and the
      notes and message edits the user has typed stay on every item whose id
      still exists.
      It prints each address of the page, the one to give the user first,
      followed by "Brief N".
      AGENT_PAGES_URL adds the base address of a reverse proxy.
      It warns about each field that the page ignores, and each file or line of
      a "context" that is not there.
      It warns when a workstream waits on the user but has no item for him, when
      one is done but nobody began its ticket on this Mac, and once for each
      dropped item on which he had typed text and not sent it. The page keeps
      such a text for him, and it answers nothing.
      --handled marks submissions as handled (auto-claiming them if needed).
      --base refuses the push if the desk is not currently at brief N.
      --repo resolves the desk's tenant from <path> instead of the working directory.
  ea-page reply <dir> <workstream> <file> [--handled N[,N...]]
      Answer the user in the conversation of a workstream with the Markdown in
      <file>. <workstream> is an id of the brief, or the id of a new request or
      of a question.
      --handled marks the messages it deals with as acted on. The others stay
      as they are, here and with progress.
  ea-page progress <dir> <workstream> "<line>" [--handled N[,N...]]
      Add a one-line update with the time to that conversation.
  ea-page fold <dir> <request> <workstream>
      Continue the conversation of a request, or of a workstream that is off
      the brief, in another workstream of the brief.
  ea-page approved <dir> <submission> <workstream>/<question> <folder> [--create]
      Write the comment that the user approved in <submission>, word for word,
      to a new file in <folder>, and print that file, the id for the comment,
      the ticket, the state the ticket must still have, the new state if he
      approved one, and his notes, as JSON. Exit 1 when no approval stands, and
      delete the files of an earlier run: then post nothing.
      "argsFile" sets the shell array "args" to the arguments that linear needs
      for the new state, so that no shell reads a name as anything else.
      For a new ticket it prints its title, team, state and person, and the
      paths of two files. Only --create writes them, "file" with the text and
      "argsFile" with all arguments of linear issue create, and only once for
      each approval, because a create whose reply was lost can have made the
      ticket. After that it says how to look for it.
  ea-page tickets [<dir>]
      Print one line per open ticket on this Mac for the repository of the desk
      <dir>, or of the working directory: number, state, title as JSON, file.
  ea-page make-ticket <dir> <workstream> <file> [--here] [--not-in-linear]
      Make a ticket on this Mac from the idea with that id, and print its number
      and its file. The first line of <file> is the title and the rest, which
      can be empty, your text. All words of the user on the idea go in by
      themselves. An idea that has a ticket gets that one again, so a second try
      is safe. --here is for a repository whose tickets go elsewhere, when his
      own words ask for one on this Mac. --not-in-linear is for an idea on which a
      create in Linear began, when none came of it: a refusal says how to look.
  ea-page move-ticket <dir> <number> <state> ["<line>"] [--he-asked]
      Set the state of a ticket on this Mac: ${STATES.map((state) => `"${state}"`).join(', ')}.
      <line> goes into its history. To add only a line, give "${SAME}" as the
      state, because the one that you know can be an old one. A ticket that the
      user closed on the page gets another state only with --he-asked, for when
      his own words since then ask for that state.
  ea-page wait <dir> [--timeout seconds] [--replace]
      Print the oldest submission no other wait has printed, as JSON, once
      there is one (exit 0). A submission with "message" is what the user wrote
      in a conversation. Exit 2 if the timeout passes first. Refuses to
      start if another wait already runs on <dir>, unless --replace is given,
      which ends that wait with exit 143. Exit 1, with nothing taken, once
      Herdr no longer has the terminal of this wait.
      It can also print a "close" request, only in a session that the page
      started, after a day without work. It prints "parallel" when the user turned
      "Work in parallel" on or off, and "stars" when he starred cards or took
      stars away. It prints "tickets" when he closed a ticket on this Mac whose
      work is open on the brief, or took that back. And it can print a "handover" request to
      an EA whose memory is full, or the outcome of its handover. For the fresh
      EA of a handover, the first wait takes the desk.
  ea-page handover <dir> <note>
      Offer the desk to a fresh EA, once a "handover" request came. It stops the
      wait of this EA, and the server checks that nothing else runs. <note> is
      the file that the fresh EA reads first. Then run ea-page wait again, which
      prints the outcome. Exit 1 when the desk was not offered.
  ea-page close <dir>
      Agree to a "close" request: the server checks that nothing is left to do,
      then ends this terminal. Exit 1 when the session stays open.
  ea-page log <dir>
      Print every submission as markdown: each item the user answered in the
      words of the brief he read, with his pick, notes, rejected options and
      edited message, each decision he vetoed, and the conversations. It claims
      none of them.
  ea-page list [--open]
      Print one line per desk of this tenant, the repository the command runs
      in: title, latest brief, how much waits on the user, URL (when the
      server runs) and desk folder. With --open, only the desks where something
      waits on the user.
  ea-page open <dir>
      Open the desk's page in the browser.
  ea-page stop
      Stop the server, which grill-page shares.
  ea-page serve
      Run the server in the foreground; brief and open start it for you.`;

await runCli('ea-page', USAGE, async () => (await import('../src/commands/ea/commands.ts')).commands);
