import { Usage } from './Usage.tsx';
import { Icon } from './Icon.tsx';
import type { PageTab } from './tenant.ts';
const GEAR =
  'M6.8 3.2L6.9 1.4L9.1 1.4L9.2 3.2L10.6 3.7L11.9 2.6L13.4 4.1L12.3 5.4L12.8 6.8L14.6 6.9L14.6 9.1L12.8 9.2L12.3 10.6L13.4 11.9L11.9 13.4L10.6 12.3L9.2 12.8L9.1 14.6L6.9 14.6L6.8 12.8L5.4 12.3L4.1 13.4L2.6 11.9L3.7 10.6L3.2 9.2L1.4 9.1L1.4 6.9L3.2 6.8L3.7 5.4L2.6 4.1L4.1 2.6L5.4 3.7ZM5.9 8a2.1 2.1 0 1 0 4.2 0 2.1 2.1 0 1 0-4.2 0Z';

type Tab = PageTab & { current: boolean };
type Props = {
  name: string;
  links: { rel: string; href: string; label: string; icon: string }[];
  settings: string;
  icons: (Tab & { icon: string })[];
  tabs: Tab[];
};
export function HeaderView({ name, links, settings, icons, tabs }: Props) {
  return (
    <>
      <p id="tenant" title={name}>
        {name}
      </p>
      <div id="header-icons">
        {links.map(({ rel, href, label, icon }) => (
          <a
            key={rel}
            href={href}
            target="_blank"
            rel="noreferrer"
            aria-label={label}
            title={label}
          >
            <Icon d={icon} />
          </a>
        ))}
        {icons.map(({ name, href, icon, current }) => (
          <a
            key={href}
            href={href}
            aria-label={name}
            title={name}
            aria-current={current || undefined}
          >
            <Icon d={icon} />
          </a>
        ))}
        <a href={settings} aria-label="Settings" title="Settings">
          <Icon d={GEAR} />
        </a>
      </div>
      <Usage />
      <div id="pages">
        {tabs.map(({ name, href, waiting, aside, current }) => (
          <a key={href} href={href} aria-current={current || undefined}>
            {name}{' '}
            {waiting ? (
              <span className="n" title={`${waiting} waiting on you`}>
                {waiting}
              </span>
            ) : null}
            {aside ? <span className="count">{aside}</span> : null}
          </a>
        ))}
      </div>
    </>
  );
}
