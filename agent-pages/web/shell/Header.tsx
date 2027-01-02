import { HeaderView } from './Header.view.tsx';
import { rootUrl } from './root.ts';
import type { Tenant, PageTab } from './tenant.ts';

export type HeaderProps = {
  tenant: Pick<Tenant, 'name' | 'links'>;
  pages: PageTab[];
  current?: PageTab;
};
const EXTERNAL = {
  repository: {
    name: 'Repository',
    icon: 'M4.5 1.8h8v12.4h-8A1.5 1.5 0 0 1 3 12.7V3.3a1.5 1.5 0 0 1 1.5-1.5ZM3 12.7a1.5 1.5 0 0 1 1.5-1.5h8M6 4.6h3.5',
  },
  pulls: {
    name: 'Pull requests',
    icon: 'M4 5v6M12 11V6a2 2 0 0 0-2-2H7.5M9.3 2.2 7.5 4l1.8 1.8M2.5 3.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0ZM2.5 12.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0ZM10.5 12.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0Z',
  },
};

const NOTE = 'M3.5 1.8h6l3 3v9.4h-9ZM9.5 1.8v3h3M5.5 8h5M5.5 10.8h5';

export function Header({ tenant, pages, current }: HeaderProps) {
  const links = Object.entries(EXTERNAL).flatMap(([rel, { name, icon }]) => {
    const link = tenant.links?.[rel];
    return link ? [{ rel, href: link.href, label: `${name}, opens a new tab`, icon }] : [];
  });
  const tabs = pages.map((page) => ({ ...page, current: page === current }));
  return (
    <HeaderView
      name={tenant.name}
      links={links}
      settings={new URL('settings', rootUrl).href}
      icons={tabs.filter(({ isIcon }) => isIcon).map((tab) => ({ ...tab, icon: NOTE }))}
      tabs={tabs.filter(({ isIcon }) => !isIcon)}
    />
  );
}
