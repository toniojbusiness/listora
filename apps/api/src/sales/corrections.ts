import type { FieldError, SaleFigures } from '@listora/api-contract';
import {
  findSitePayout,
  keepCorrectedFees,
  loadPaidStatements,
  loadSaleLines,
  loadSaleLinesNow,
  lockSaleItems,
  saveSitePayout,
  type ConsignmentLine,
} from '@listora/consignment';
import { inTransaction, type DbExecutor } from '@listora/db';
import {
  correctSale,
  SaleCorrectionRefused,
  SaleNotFoundError,
  SaleStateError,
} from '@listora/sales';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { findClient } from '../clients/repository.ts';
import { CONFIRM_HEADER, CONFIRM_WORD } from '../confirm.ts';
import { dollars, monthName, sellerDay } from '../consignment/checks.ts';
import { contractRoute } from '../contract/routes.ts';
import { ApiError, notFound, validationFailed } from '../errors.ts';
import type { ApiRouteContext } from '../features.ts';
import type { Tenant } from '../tenancy.ts';

import { oneSaleView, type SaleViewContext } from './routes.ts';

/** How far ahead of the server's clock a corrected sale time may be (a phone's clock drifts). */
const SOLD_AT_FUTURE_TOLERANCE_MS = 5 * 60_000;

/**
 * Correcting a recorded sale's figures (`correctSale`, docs/features/sales.md, "Correcting a
 * sale"): the figures move in `@listora/sales`; here the request is checked, a payout the
 * seller typed for the sale follows what the buyer paid, fees she corrects on a client's sale
 * count as entered by her, and a sale on a paid statement is saved only once she typed the word.
 */
export function registerSaleCorrectionRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  const views: SaleViewContext = { adapters: deps.connections.adapters, urls: deps.storage };

  contractRoute(app, deps, 'correctSale', async ({ tenant, db, params, query, body, request }) =>
    inTransaction(db, async (trx) => {
      const day = sellerDay(query.timeZone, deps.now());
      checkFigures(body, deps.now());
      // The items' locks first, as a typed payout and a statement's payment take them.
      await lockSaleItems(trx, tenant.accountId, params.saleId);
      const before = await loadSaleLines(trx, tenant.accountId, day.timeZone, params.saleId);
      if (before.rows.length === 0) throw notFound('Sale');
      const typedPayoutCents = await findSitePayout(trx, tenant.accountId, params.saleId);

      const result = await corrected(() =>
        correctSale(trx, {
          accountId: tenant.accountId,
          saleId: params.saleId,
          userId: tenant.userId,
          timeZone: day.timeZone,
          ...(body.soldAt === undefined ? {} : { soldAt: new Date(body.soldAt) }),
          ...(body.marketplace === undefined ? {} : { marketplace: body.marketplace }),
          ...(body.items === undefined
            ? {}
            : {
                prices: new Map(
                  body.items.map((item) => [item.itemId, item.salePrice.amountCents]),
                ),
              }),
          ...(body.shippingCharged === undefined
            ? {}
            : { shippingChargedCents: body.shippingCharged.amountCents }),
          ...(body.fees === undefined ? {} : { feesCents: body.fees.amountCents }),
          ...(body.shippingCost === undefined
            ? {}
            : { shippingCostCents: body.shippingCost.amountCents }),
        }),
      );

      if (result.changes.length > 0) {
        const changed = new Set(result.changes.map((change) => change.figure));
        if (changed.has('fees') && body.fees !== undefined) {
          // On a client's sale the fees she set are the payout she entered, as if typed.
          if (before.rows.some((row) => row.clientId !== null)) {
            await keepCorrectedFees(
              trx,
              tenant.accountId,
              params.saleId,
              result.buyerPaidCents - body.fees.amountCents,
            );
          }
        } else if (
          typedPayoutCents !== undefined &&
          (changed.has('sale_price') || changed.has('shipping_charged'))
        ) {
          // The payout she typed stays what she typed; the fees are what is left of what the
          // buyer paid now.
          if (typedPayoutCents > result.buyerPaidCents) {
            throw validationFailed(
              [{ field: 'fees', message: 'must be sent when the typed payout no longer fits' }],
              `The payout you typed for this sale, ${dollars(typedPayoutCents)}, is more than the ${dollars(result.buyerPaidCents)} the buyer paid with this change. Correct the fees as well.`,
            );
          }
          await saveSitePayout(trx, tenant.accountId, params.saleId, {
            payoutCents: typedPayoutCents,
            buyerPaidCents: result.buyerPaidCents,
          });
        }

        const now = await loadSaleLinesNow(trx, tenant.accountId, day.timeZone, params.saleId);
        const asked = await paidStatementSentence(trx, tenant, before.paid, now);
        if (asked !== null && !typedTheWord(request)) {
          // Thrown inside the transaction: nothing of the correction is kept.
          throw new ApiError(
            'confirmation_required',
            `${asked} Nothing has changed yet. To save the change anyway, type the word and send it again.`,
            { fieldErrors: [{ field: CONFIRM_HEADER, message: asked }] },
          );
        }
      }
      return { status: 200, body: await oneSaleView(trx, tenant, params.saleId, views) };
    }),
  );
}

/** `422` naming every figure that cannot be saved as sent. */
function checkFigures(body: SaleFigures, now: Date): void {
  const errors: FieldError[] = [];
  if (body.soldAt !== undefined) {
    const soldAt = new Date(body.soldAt).getTime();
    if (soldAt > now.getTime() + SOLD_AT_FUTURE_TOLERANCE_MS) {
      errors.push({ field: 'soldAt', message: 'must not be in the future' });
    } else if (soldAt < Date.UTC(2000, 0, 1)) {
      errors.push({ field: 'soldAt', message: 'must be a day from 2000 on' });
    }
  }
  const seen = new Set<string>();
  for (const [index, item] of (body.items ?? []).entries()) {
    const field = `items[${String(index)}]`;
    if (seen.has(item.itemId)) errors.push({ field, message: 'lists an item twice' });
    seen.add(item.itemId);
    if (item.salePrice.amountCents < 0) {
      errors.push({ field: `${field}.salePrice`, message: 'must not be negative' });
    }
  }
  for (const key of ['shippingCharged', 'fees', 'shippingCost'] as const) {
    const amount = body[key];
    if (amount !== undefined && amount.amountCents < 0) {
      errors.push({ field: key, message: 'must not be negative' });
    }
  }
  if (errors.length > 0) {
    const aboutTheDay = errors.some((error) => error.field === 'soldAt');
    throw validationFailed(
      errors,
      aboutTheDay
        ? 'The day it sold must be today or earlier, from 2000 on.'
        : 'Enter amounts of $0 or more, and each item once.',
    );
  }
}

/** Runs the correction, answering its refusals as the contract's errors. */
async function corrected<T>(command: () => Promise<T>): Promise<T> {
  try {
    return await command();
  } catch (error) {
    if (error instanceof SaleNotFoundError) throw notFound('Sale');
    if (error instanceof SaleStateError) {
      throw new ApiError('invalid_state_transition', error.userMessage, { cause: error });
    }
    if (error instanceof SaleCorrectionRefused) {
      throw validationFailed(
        [{ field: error.field, message: 'cannot be saved as sent' }],
        error.userMessage,
      );
    }
    throw error;
  }
}

/** Whether the request carries the word she typed in the question (`Listora-Confirm`). */
function typedTheWord(request: Pick<FastifyRequest, 'headers'>): boolean {
  const typed = request.headers[CONFIRM_HEADER];
  return typeof typed === 'string' && typed.trim().toLowerCase() === CONFIRM_WORD;
}

/**
 * For a sale with lines on paid statements: what the correction does to each client's share,
 * in a sentence per statement, or null when no paid share would differ. `paid` are the frozen
 * lines as they were paid; `now` the sale's lines as they would be paid with the correction.
 */
async function paidStatementSentence(
  db: DbExecutor,
  tenant: Tenant,
  paid: readonly (ConsignmentLine & { statementId: string })[],
  now: readonly ConsignmentLine[],
): Promise<string | null> {
  const differences = new Map<string, { paidCents: number; nowCents: number; clientId: string }>();
  for (const line of paid) {
    if (line.kind !== 'sale' || line.saleItemId === null) continue;
    const current = now.find((candidate) => candidate.saleItemId === line.saleItemId);
    const entry = differences.get(line.statementId) ?? {
      paidCents: 0,
      nowCents: 0,
      clientId: line.clientId,
    };
    entry.paidCents += line.clientShareCents;
    entry.nowCents += current?.clientShareCents ?? 0;
    differences.set(line.statementId, entry);
  }
  const changed = [...differences].filter(([, entry]) => entry.paidCents !== entry.nowCents);
  if (changed.length === 0) return null;
  const statements = new Map(
    (await loadPaidStatements(db, tenant.accountId)).map((statement) => [statement.id, statement]),
  );
  const sentences: string[] = [];
  for (const [statementId, entry] of changed) {
    const statement = statements.get(statementId);
    const client = await findClient(db, tenant, entry.clientId);
    const whose = client === undefined ? "a client's" : `Client ${String(client.number)}'s`;
    const which =
      statement === undefined ? 'statement' : `statement for ${monthName(statement.month)}`;
    const difference = Math.abs(entry.nowCents - entry.paidCents);
    sentences.push(
      `This sale is on ${whose} ${which}, which you marked paid. With this change their share of it comes to ${dollars(entry.nowCents)}, not the ${dollars(entry.paidCents)} you paid them: ${dollars(difference)} ${entry.nowCents > entry.paidCents ? 'more' : 'less'}.`,
    );
  }
  return `${sentences.join(' ')} The paid statement stays as it is, so settle the difference with them yourself. Nothing changes on a shop.`;
}
