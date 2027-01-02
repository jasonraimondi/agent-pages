# Question writing, evidence and gates

Shared rules for every question, option, context entry and gate Jason reads on `grill-page` or `ea-page`.

## Write each question

Jason makes the call without reading the code, so apply these five rules to every title, headline, question, option, concern and settled entry — rewriting peer or subagent prose to match:

1. **Lead with the concrete consequence for a real person.** Open with one plain sentence saying what happens today to someone Jason can picture ("A reader who stays on the page for 30 minutes is signed out"), ask in those same terms, and attach the code lines as `context` evidence rather than leading with line numbers or symbol names.
2. **Keep sentences short and active.** Put one topic in each sentence, use simple common words, and explain any code name on first use. A question that needs a paragraph is two questions; expand only when the call turns on system context Jason may not hold, using an inline `code` illustration for each proposal.
3. **Use one consistent name for the same thing** across the entire session. Keep code, file paths and technical identifiers exact in backticks.
4. **Put the trade-off in each option and a one-clause reason on the recommendation.** Each option description states what changes and what it costs in one short line.
5. **Put separate points in a list.** When a `question`, `detail`, `message` or draft holds several points that each stand alone, give the point in the first line (in a `question`, the consequence and the ask together), then one line per idea, each starting with `- `: "A deleted photo stays in shared albums. Should it go there too?", then "- Three people reported it." and "- About 200 albums hold one." Keep an argument whose steps build on each other in sentences, and headlines, summaries and option descriptions too, because the page joins their lines.

**Exception for `action.message`:** Drafts Jason copies and sends himself (`action.message` on `ea-page`) are exempt from rules 1 to 4 — write them in Jason's natural voice so he can paste and send them directly.

## Question fields, context and formatting

- **`id`:** unique within its round across `questions` and `settled` on `grill-page`; on `ea-page`, letters, digits, `.`, `_` and `-` only, unique across `actions`, `questions` and `concerns` in the workstream.
- **`header`** (optional): short label for the question chip.
- **`question`:** the question text.
- **`options`:** 2 to 4 entries with unique `label`s, optional `description`, and exactly one `recommended: true`. Leave out "Other" because every question has a notes field.
- **`multiSelect`** (optional, default `false`): `true` allows picking multiple options.
- **`escalated`** (optional, default `false`): set `escalated: true` on every question whose answer lets you act or closes a check; the page labels it "Your call".
- **`panel`** (optional): other agents' answers shown above the options: `{ "name": "panel-opus", "answer": "<option label or free text>", "confidence": "high|medium|low", "reason": "...", "evidence": ["src/a.ts:12"] }` (`confidence`, `reason` and `evidence` are optional). An `answer` matching an option's `label` tags that option with `name`.
- **`context`** (optional) holds any mix of:
  - **File range:** `{ "path": "/abs/path/file.ts", "lines": "12-24", "highlight": "18" }`. `path` must be absolute. `lines` is optional (defaults to `1-60`, capped at `400` lines, format `"40"` or `"40-48"`). `highlight` is optional (format `"42"` or `"42,44-45"`, capped at `400` lines). Trim the range to what matters and highlight the key line.
  - **Inline code:** `{ "label": "proposed", "code": "..." }`, for code not yet on disk, proposal sketches, or exact draft text.
  - **Diff:** `{ "label": "ui.js, save()", "diff": " keep\n-old\n+new" }`, for a merge question, plan or review that turns on a few changed lines. Start each unchanged line with a space, or an unchanged list item (`- x`) shows as removed. Send at most about 15 lines, only those that decide the answer, and link the PR for the rest (the push refuses over `400`). In a message on `ea-page`, a fenced `diff` block is drawn the same way, without the label and the count.
  - **Picture:** `{ "label": "Sign-out notice, at 390px", "image": "/abs/path/notice.png" }`. `image` must be an absolute path to a `png`, `jpg`, `jpeg`, `gif` or `webp` file of at most 10 MB; `label` is its caption and alt text. Show every screenshot or visual this way because Jason may read on a phone where a raw path opens nothing. The push copies the file into the session or desk folder, so push again after retaking a picture.
  - **Sound or video:** `{ "label": "The new mix", "audio": "/abs/path/mix.wav" }` or `{ "label": "The motion, 6 seconds", "video": "/abs/path/motion.mp4" }`, under the same rules as a picture, at most 100 MB. Show everything to hear or watch this way, in place of an `afplay` or `open` command: Jason plays it on the page, on his phone too. `audio` takes `wav`, `mp3` and `m4a` (AAC), and `video` takes `mp4` (H.264 with AAC); the push refuses a file that was cut off, and refuses other content with the `ffmpeg` command that converts it.
  - **HTML file:** `{ "label": "The new list, to click through", "html": "/abs/path/index.html" }`, under the same rules as a picture, for a prototype to try: a tap opens it full size in its own tab, on his phone too. Send one self-contained file, with its CSS and JavaScript inline and its images and fonts as `data:` URLs, because it can load nothing else, neither a file beside it nor anything from the network. Keep its state in variables: `localStorage`, `sessionStorage`, `indexedDB` and `document.cookie` throw a `SecurityError`, which ends a script that does not catch it. `eval`, WebAssembly, workers, downloads and writing to the clipboard fail too, and `history.pushState` to another path throws on his phone though it works in Chrome, so switch views without changing the address. Forms reach its own `submit` handler and go no further, and links that open a new tab do nothing.
- **Inline formatting:** Backticks render as code, `**bold**` as bold, and `[label](https://...)` as a link that opens in a new tab across titles, headers, questions, option descriptions, settled decisions and reasons, and panel answers and reasons. Look up real URLs rather than guessing from IDs.

## Gate rounds

A **gate** is a question whose answer lets you act or closes a check: starting a build, sending or creating something in Jason's name, or passing a user check. Mark every gate `escalated: true`, and act only on an option Jason explicitly selected. Recommend the non-mutating option named below unless you have evidence for another.

**A PR of agent-pages** follows "Merging" in `~/Code/jason/agent-pages/AGENTS.md`: read it before you merge or ask. It says what an EA merges without a gate, and when a PR is ready. What it leaves to Jason goes in a merge gate as below, and the early merge gate is not used there.

- **Start gate** (once a handoff is written): ask "Start the build?", attach the handoff's task list as a `context` file range, and give its path. Options: `Build here`, `New session`, `Not yet` (recommend from the size of the work).
- **Early merge gate** (when a draft PR is open, and its second reader and local tests are done or under way): ask for a yes in advance to merge that PR once it is ready. Read the whole diff first, and offer it only for repairs and inner changes without a **visible change**: a difference in a page, a text, a command or what it prints, a setting, a default, what gets saved, what an agent may do, secrets, or how merges work. When in doubt the change is visible, and it stays so when he has seen pictures of it. A PR with a visible change waits for the merge gate. Say in `question` what changes, what is still running, and the head commit. Options: `Merge <PR> as soon as it is ready` (`Merge and install <PR> as soon as it is ready` for dotfiles), `Ask me when it is ready`. Recommend the first. When the PR is ready before he answers, put the merge gate in its place.
  - **The yes covers** that PR at the commit in the question, and later commits that only repair: a red test, a finding of the review, an update from `main`. It covers marking the draft ready, one merge, and the install when the option names it. Another PR of a stack is covered only when the option names it with its order.
  - **Ready** means all of this for the same last commit:
    1. Every check on GitHub passed. Find out why a check was skipped: it is no pass, and holds up the merge unless it had nothing to do for this change.
    2. The tests that GitHub does not run passed on this Mac.
    3. The second reader, who also read the repairs, has no open blocker or major finding.
    4. It merges into `main` without a conflict.
    5. You read what came after the commit of the yes, and it holds only repairs: `git log -p --first-parent --remerge-diff <yes>..<last>`, which leaves out what an update brought from `main`. After a rebase, use `git range-diff origin/main <yes> <last>` and read each commit that it lists as new or changed.
  - **The yes ends** 24 hours after he submitted it, or earlier when:
    - he says stop, in any words and anywhere;
    - a later commit makes a visible change;
    - a repair grows into other work, or the review asks for a choice that is his;
    - a condition stays red after a repair, or the same test passes on GitHub and fails on this Mac, or the reverse;
    - the merge command stops for another reason than a check that still runs or a PR that changed in the last minute. Look at the PR before anything else, because the merge can have happened. Then the yes still covers finishing the install.

    An ended yes does not come back. Once the PR meets the conditions of a merge gate, ask in one that begins with what changed since his yes.
- **Merge gate** (when a PR is reviewed and every check passed, unless a yes in advance covers it): one question per PR, with **proof** that Jason can judge without opening the PR. Write it in `question`, with what changes for him as the first line and the rest as a list (rule 5):
  - what changes for him, and what is untested or does not work yet;
  - pictures as `context`: before and after for a visible change, each step for a flow. With nothing to see, the output of a real run as inline `code`;
  - the test and review results, in numbers;
  - one way to try it: a command, or a link that already works, with what he should see and whether he can do it before the merge or only after it.

  Options: `Merge <PR>` (`Merge and install <PR>` for dotfiles and agent-pages), `Not yet`. Get missing proof before you ask. The proof is complete when each point is there, or the question says why it cannot be; an untested case that you name does not make it incomplete. Recommend the merge only then. The merge option covers marking the draft ready. Under either gate, merge exactly the commit that you tested: give it to `merge-and-install <repository> <pr> <commit>`, or in another repository, in full, to `gh pr merge --match-head-commit`. After the merge, remove the worktree that was made for the build if it is clean.
- **Check round** (once work is built): one question per check only Jason can run, after you run every check you can yourself. Give the exact steps, the URL or command, the stage it must be deployed to, and what he should see. Options: `Pass`, `Fail`, `Not tested` (recommended). Invite a screenshot in the notes. Fix each `Fail`, then ask that check again.
- **Draft gate** (before you send or create anything in Jason's name — Slack message, ticket, PR comment or email): one `escalated: true` question per item. Put the exact text in an inline `code` `context` entry and name the destination in the question. Options: `Send`, `Edit`, `Don't send` (recommended). `Send` authorizes that exact text at that exact destination only. After `Edit`, show the revised text in the next round or brief. (On `ea-page`, a draft Jason copies and sends *himself* goes in `action.message`, and an update of a Linear ticket goes in the `draft` of a question, not a Draft gate.)
