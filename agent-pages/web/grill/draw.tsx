import { render } from '../shared/render.tsx';
import { drawSessions } from './shelf.tsx';
import { Session } from './Session.tsx';

export function drawSession() {
  render(<Session />, document.getElementById('main'));
}

export function draw() {
  drawSession();
  drawSessions();
}
