/**
 * Where each feature's row sits in the side list, top to bottom, as on the iPad's sidebar
 * (docs/features/design.md, "The sidebar"): the areas first, then the desk work. Every feature
 * of the first version has its place here already, so a screen piece reads its own line and
 * edits nothing shared: `order: NAV_ORDER.money`.
 */
export const NAV_ORDER = {
  today: 10,
  items: 20,
  sales: 30,
  money: 40,
  clients: 50,
  clientUpdates: 60,
  pickups: 70,
  reports: 80,
  backups: 90,
  settings: 100,
} as const;
