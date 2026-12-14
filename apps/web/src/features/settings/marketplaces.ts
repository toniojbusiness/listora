// How a marketplace connection reads in Settings, as the iPad's `MarketplaceRow`. The status is
// the server's (`statusDisplay`), shown as given.
import type { Connection } from './queries.ts';

const NAMES: Readonly<Record<string, string | undefined>> = {
  ebay: 'eBay',
  depop: 'Depop',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  vinted: 'Vinted',
};

/** The marketplace's own spelling; an id this build does not know shows as sent. */
export function marketplaceName(id: string): string {
  return (Object.hasOwn(NAMES, id) ? NAMES[id] : undefined) ?? id;
}

const MODES: Readonly<Record<string, string | undefined>> = {
  api: 'API',
  automation: 'Automation',
  assisted: 'Assisted',
};

/** "API", "Automation", or "Assisted"; nothing for a mode added after this build. */
export function modeLabel(mode: string): string | undefined {
  return Object.hasOwn(MODES, mode) ? MODES[mode] : undefined;
}

/** The three ways Listora works with a marketplace, in the iPad's words. */
export const MODE_NOTES = [
  {
    title: 'API',
    detail: "Listora makes each change through the marketplace's API and checks it there.",
  },
  {
    title: 'Automation',
    detail:
      "Listora makes each change on the marketplace's website in your linked session and checks it there.",
  },
  {
    title: 'Assisted',
    detail: "Listora prepares each step, and you finish it in the marketplace's app.",
  },
] as const;

/**
 * The line under "Linked marketplaces", from each connection's status as the server toned it:
 * how many need her, else how many work.
 */
export function connectionsSummary(connections: readonly Connection[]): {
  readonly text: string;
  readonly needsAttention: boolean;
} {
  const toned = (tones: readonly string[]): number =>
    connections.filter((connection) => tones.includes(connection.statusDisplay.tone)).length;
  const problems = toned(['failed', 'action_needed']);
  if (problems > 0) {
    return {
      text: problems === 1 ? '1 needs attention' : `${String(problems)} need attention`,
      needsAttention: true,
    };
  }
  const working = toned(['success']);
  return {
    text: working === 0 ? 'None linked yet' : `${String(working)} working`,
    needsAttention: false,
  };
}
