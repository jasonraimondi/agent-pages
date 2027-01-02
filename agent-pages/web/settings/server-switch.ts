import { follow, request } from '../shared/requests.ts';
import { switchFrom, type SwitchChoice } from './responses.ts';

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A switch that the server keeps, on every device. `onShow` gets each choice that it shows. Returns a function that asks for its state again. */
export function serverSwitch(
  id: string,
  api: string,
  onShow: (choice: SwitchChoice) => void = () => {},
) {
  const input = document.querySelector<HTMLInputElement>(`#${id}`);
  const status = document.getElementById(`${id}-problem`);
  if (!input || !status) throw new Error(`Missing switch ${id}`);
  let choice: SwitchChoice | null = null;
  let isSaving = false;

  function show(problem: string) {
    if (!input || !status) return;
    input.checked = choice?.on ?? false;
    input.setAttribute('aria-disabled', String(isSaving || !choice?.links.choose));
    if (choice) onShow(choice);
    status.textContent = problem;
  }
  async function load(failure = '') {
    if (isSaving) return;
    const asked = choice;
    let problem = failure;
    const next = await request(api)
      .then(switchFrom)
      .catch((err: unknown) => {
        problem ||= `This cannot be set now: ${errorMessage(err)}.`;
      });
    // A change since then has a newer answer.
    if (isSaving || choice !== asked) return;
    choice = next ?? choice;
    show(problem);
  }
  input.addEventListener('click', (e) => {
    if (input.getAttribute('aria-disabled') === 'true') e.preventDefault();
  });
  input.addEventListener('change', async () => {
    const before = choice;
    if (!before?.links.choose || isSaving) return show('');
    choice = { ...before, on: !before.on };
    isSaving = true;
    show('');
    let problem = '';
    choice = await follow(before.links.choose, { on: !before.on })
      .then(switchFrom)
      .catch((err: unknown) => {
        problem = `Not saved: ${errorMessage(err)}.`;
        return before;
      });
    isSaving = false;
    show(problem);
    if (problem) void load(problem);
  });
  return () => load();
}
