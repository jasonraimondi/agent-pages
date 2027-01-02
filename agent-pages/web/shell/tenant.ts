import type { Links } from '../../server.ts';

export type PageTab = {
  name: string;
  href: string;
  waiting: number;
  aside?: number;
  isIcon?: boolean;
};
export type Tenant = {
  name: string;
  href: string;
  waiting: number;
  blocked: number;
  working: number;
  doing: number;
  current: boolean;
  links?: Links;
};

export const tenantKeyOf = (tenant: Tenant) => tenant.href.match(/\/t\/([^/]+)\//)?.[1] ?? '';
/** The key ends in a hash of the tenant's folder, so its colour stays, and two names with the same letters differ. */
export const hueOf = (key: string) => `0.12 ${parseInt(key.slice(-6), 16) % 360 || 0}`;

export const initials = (name: string) => Array.from(name).slice(0, 2).join('').toUpperCase();
