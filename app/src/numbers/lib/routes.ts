import type { AppHref } from './access';

/** Numbers has its own route tree; /pay must never open the pay-document screen. */
export function numbersHref(href: AppHref): `/numbers${AppHref}` {
  return `/numbers${href}`;
}
