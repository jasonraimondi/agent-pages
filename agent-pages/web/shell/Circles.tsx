import { CirclesView } from './Circles.view.tsx';
import { hueOf, initials, tenantKeyOf, type Tenant } from './tenant.ts';

type Props = { tenants: Tenant[]; canReorder: boolean; draggedKey: string | null };
function circle(tenant: Tenant) {
  const { name, href, waiting, blocked, working, doing, current } = tenant;
  const key = tenantKeyOf(tenant);
  const work = [
    working > 0 && `${working} ${working === 1 ? 'agent' : 'agents'} working`,
    doing > 0 && `${doing} ${doing === 1 ? 'task' : 'tasks'} in progress`,
  ];

  return {
    name,
    href,
    waiting,
    blocked,
    current,
    key,
    initials: initials(name),
    hue: hueOf(key),
    title: [name, ...work].filter(Boolean).join(', '),
    work: working > 0 ? 'working' : doing > 0 ? 'doing' : undefined,
    label: [name, waiting && `${waiting} waiting on you`, blocked && `${blocked} blocked`, ...work]
      .filter(Boolean)
      .join(', '),
  };
}
export type Circle = ReturnType<typeof circle>;
export function Circles({ tenants, canReorder, draggedKey }: Props) {
  return (
    <CirclesView circles={tenants.map(circle)} canReorder={canReorder} draggedKey={draggedKey} />
  );
}
