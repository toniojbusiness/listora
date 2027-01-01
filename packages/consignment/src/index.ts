/**
 * Consignment money (docs/features/consignment.md): the deal's terms, the split of a client
 * item's sale, monthly statements, payouts, and the seller's take-home. The rules are pure
 * (terms.ts, split.ts, lines.ts, statement.ts, take-home.ts, supplies.ts, month.ts); store.ts
 * reads the sales they are computed from and keeps what was paid.
 */
export { itemNets, returnLine, saleLines } from './lines.ts';
export type {
  ConsignmentLine,
  ConsignmentLineBasis,
  ConsignmentSaleRow,
  ItemNet,
} from './lines.ts';
export {
  daysBetween,
  FIRST_MONTH_YEAR,
  isMonth,
  LAST_MONTH_YEAR,
  monthFirstDay,
  monthLastDay,
  monthOf,
  monthsThrough,
  nextMonth,
} from './month.ts';
export { clientShareRate, splitNet } from './split.ts';
export type { Split } from './split.ts';
export {
  isCarriedOver,
  linesThrough,
  openMonths,
  payBlocker,
  sortedLines,
  statementStatus,
  statementTotals,
} from './statement.ts';
export type { PayBlocker, StatementStatus, StatementTotals } from './statement.ts';
export {
  correctPayout,
  deletePaidStatement,
  deleteSitePayout,
  deleteTerms,
  EstimatedLineError,
  findKeptSitePayout,
  type KeptSitePayout,
  findSitePayout,
  insertTerms,
  keepCorrectedFees,
  loadMonthLines,
  loadOpenLines,
  loadOwnSales,
  loadPaidLines,
  loadPaidStatements,
  loadSaleLines,
  loadSaleLinesNow,
  loadSaleMoney,
  loadSaleRows,
  SALE_CLIENT_ID,
  SOLD_FOR_CLIENT,
  loadTerms,
  lockClientSoldItems,
  lockSaleItems,
  payStatement,
  saleHasPaidLine,
  saveSitePayout,
} from './store.ts';
export type {
  LoadedSaleRow,
  NewTerms,
  PaidLine,
  PaidLineFilter,
  PaidStatement,
  SaleLines,
  SaleMoneyRows,
  SaleScope,
  StatementPayment,
} from './store.ts';
export { restockPace } from './supplies.ts';
export type { RestockPace } from './supplies.ts';
export { takeHome } from './take-home.ts';
export type { OwnSale, TakeHome, TakeHomeInput } from './take-home.ts';
export { MAX_TERMS_VERSIONS, STANDARD_TERMS, termsOn, termsTimeline } from './terms.ts';
export type { ConsignmentTerms } from './terms.ts';
