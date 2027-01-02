import { assert, it } from '@effect/vitest';
import { harnessOf } from './harness.ts';

const answer = { status: 'done', summary: 'Three pages.', tests: '', openQuestions: [] };
const claude = harnessOf({ family: 'claude', model: 'opus:high' });
const pi = harnessOf({ family: 'gpt', model: 'gpt-6-luna' });

const claudeSays = (more: object) =>
  JSON.stringify({ is_error: false, result: '', structured_output: answer, ...more });
const piSays = (...more: object[]) => {
  const content = [{ type: 'text', text: JSON.stringify(answer) }];
  const message = { role: 'assistant', content, stopReason: 'stop' };
  return [{ type: 'message_end', message }, ...more]
    .map((event) => JSON.stringify(event))
    .join('\n');
};
const settled = { type: 'agent_settled' };
const ended = (code: number, printed: string) => ({ code, printed, complaint: '' });

it('takes an answer only from a run that ended well', () => {
  assert.equal(claude.read(ended(0, claudeSays({}))).kind, 'answer');
  assert.equal(claude.read(ended(1, claudeSays({}))).kind, 'error');
  assert.equal(pi.read(ended(0, piSays(settled))).kind, 'answer');
  assert.equal(pi.read(ended(1, piSays(settled))).kind, 'error');
  assert.equal(pi.read(ended(0, piSays())).kind, 'error');
});

it('names a refused step without what it would have written', () => {
  const write = { file_path: '/code/shop/key.txt', content: 'hunter2' };
  const permission_denials = [
    { tool_name: 'Write', tool_input: write },
    { tool_name: 'Bash', tool_input: { command: `echo ${'x'.repeat(500)}` } },
  ];
  const end = claude.read(ended(0, claudeSays({ permission_denials })));
  assert.equal(end.kind, 'answer');
  const [written, run] = end.kind === 'answer' ? end.refused : [];
  assert.equal(written, 'Write /code/shop/key.txt');
  assert.isBelow(run.length, 210);
});
