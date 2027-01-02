import { runCli } from '../commands/cli.ts';
import { FAMILY_NAMES, KINDS, MOST_ON_A_PLAN, VENDORS } from './table.ts';

const USAGE = `usage:
  ea-helper limits
      Print what is left of each plan, in percent, and how many helpers run on it.
      "left" is null, with the reason in "why", where nobody tells it.
  ea-helper pick <desk> <kind> [--built-by gpt|claude]
      Print who gets work of this kind now, why, and the other choices. <kind> is
      ${KINDS.join(', ')}.
      A review needs --built-by, because another family than the builder does it.
  ea-helper run <desk> <task> <kind> --cwd <folder> --brief <file>
                [--built-by gpt|claude] [--as <family>[:<model>]]
  ea-helper run <desk> <task> <kind> --brief <file> --resume <resumeId>
      Give the work in <file> to a helper, wait until it ends, and print its record:
      { status, family, model, summary, commits, tests, openQuestions, resumeId }.
      Run it in the background. Exit 0 when the status is "done", 3 when it is
      "blocked", "failed" or "limit", and 1 when nothing was started. A signal
      to this command also ends the helper, and it still prints the record.
      <folder> is a checkout of the repository of the desk. A helper that does not
      build gets reading tools only, so put a diff that it needs into a file.
      Claude and GPT build. GPT does so without a guard, with the settings of the user.
      --as names the helper in place of the table: ${FAMILY_NAMES.join(', ')}.
      It starts also with little left of the plan, but never without a yes of the
      user for the vendor, or with nothing left.
      When ${MOST_ON_A_PLAN} helpers run on each plan that may do the work, it waits for a place.
      --resume goes on with an earlier run of this desk, in its folder.
  ea-helper allow <desk> ${VENDORS.join('|')} --submission <n>
      Store that the files of the repository of the desk may go to this vendor,
      on the yes that the user gave in submission <n> of the desk.`;

// Git would take these for the repository of any folder, and a yes of the user holds for one repository.
for (const name of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) {
  delete process.env[name];
}

await runCli('ea-helper', USAGE, async () => (await import('../commands/helper.ts')).commands, {
  hasServer: false,
});
