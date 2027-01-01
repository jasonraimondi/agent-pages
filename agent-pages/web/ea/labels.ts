export const STATUS = {
  'waiting-on-you': 'Waiting on you',
  'in-progress': 'In progress',
  blocked: 'Blocked',
  'on-track': 'On track',
  done: 'Done',
  later: 'Later',
  request: 'Not picked up yet',
  talk: 'Not on the brief',
  off: 'Off the brief',
  left: 'Off the brief',
};

export const RESPONSES = [
  {
    label: 'Agree',
    description: 'The plan is right. This does not approve sending, merging or changing anything.',
  },
  { label: 'Leave it', description: 'Do nothing about this concern.' },
  { label: 'Talk it through', description: 'Discuss it before anything happens.' },
];

export const PARTS = {
  question: { todo: 'To answer', across: false },
  concern: {
    todo: 'To answer',
    across: true,
    legend: 'Your response',
    choices: RESPONSES,
    many: false,
  },
  action: {
    todo: 'To do',
    across: false,
    legend: undefined,
    choices: [{ label: 'Done' }],
    many: true,
  },
};
