import { render } from '../shared/render.tsx';
import { ready, statusShown, waiting } from '../../answer.mjs';
import { $ } from './desk.ts';
import { answers, answersOf } from './answers.ts';
import { current } from './navigation.ts';
import { view } from './brief.ts';
import { startDesk } from './events.ts';
import { STATUS } from './labels.ts';
import { Brief } from './Brief.tsx';
import { Tabs } from './Tabs.tsx';

/** The button that opens the workstream list on a narrow screen. Its markup is in the page, for `drawer`. */
function drawToggle() {
  if (!view) return;
  const ws = view.workstreams.find((w) => w.id === current);
  $('#drawer-toggle')!.hidden = !ws;
  if (!ws) return;
  const own = answersOf(ws);
  const badges = [
    ['ready', own.filter(ready).length],
    ['waiting', own.filter(waiting).length],
  ].map(([name, n]) => {
    const badge = $(`#drawer-toggle .${name}`)!;
    badge.textContent = n ? `${n} ${name}` : '';
    badge.hidden = n === 0;
    return badge.textContent;
  });
  const status = $('#drawer-toggle .status')!;
  status.hidden = own.some(waiting);
  const shown: keyof typeof STATUS = statusShown(ws.status, own);
  status.dataset.status = shown;
  status.textContent = STATUS[shown];
  $('#drawer-toggle .current')!.textContent = ws.name;
  // Without this the button's name is only the workstream, and nothing says that it opens the list.
  $('#drawer-toggle')!.setAttribute(
    'aria-label',
    ['Workstreams: ' + ws.name, ...badges, status.hidden ? '' : status.textContent]
      .filter(Boolean)
      .join(', '),
  );
}

function draw() {
  render(<Brief />, $('main'));
  if (!view) return;
  render(<Tabs />, $('#drawer'));
  const open = [...answers.values()].filter(waiting).length;
  document.title = (open ? `(${open}) ` : '') + view.title;
  drawToggle();
}

startDesk(draw);
