// What the money screens read and change, through the typed API client. Every read is keyed
// under `money`; after a change every read of the app is asked again, since a typed payout or a
// payout marked paid also changes what the sale's page, Today, and the client's page show.
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { newIdempotencyKey, TYPED_REMOVAL } from '../../api/client.ts';
import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import type { ClientStatement, Money } from './words.ts';

export const moneyKeys = {
  takeHome: (month: string) => ['money', 'take-home', month] as const,
  payday: (month: string) => ['money', 'payday', month] as const,
  supplies: (month: string) => ['money', 'supplies', month] as const,
  statements: (clientId: string) => ['money', 'statements', clientId] as const,
  statement: (clientId: string, month: string) => ['money', 'statement', clientId, month] as const,
  saleSplit: (saleId: string) => ['money', 'sale-split', saleId] as const,
};

/** The seller's take-home for a month (`getTakeHome`). */
export function useTakeHome(month: string) {
  const api = useApi();
  return useQuery({
    queryKey: moneyKeys.takeHome(month),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/consignment/take-home', {
          params: { query: { month, timeZone: sellerTimeZone() } },
          signal,
        }),
      ),
  });
}

/** What every client is owed for a month, by client number (`getPayday`). */
export function usePayday(month: string) {
  const api = useApi();
  return useQuery({
    queryKey: moneyKeys.payday(month),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/consignment/payday', {
          params: { query: { month, timeZone: sellerTimeZone() } },
          signal,
        }),
      ),
  });
}

/** A month's supplies log (`getSuppliesLog`). */
export function useSupplies(month: string) {
  const api = useApi();
  return useQuery({
    queryKey: moneyKeys.supplies(month),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/consignment/supplies', { params: { query: { month } }, signal })),
  });
}

/** A client's statements, the newest month first (`listClientStatements`). */
export function useClientStatements(clientId: string) {
  const api = useApi();
  return useQuery({
    queryKey: moneyKeys.statements(clientId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/consignment/clients/{clientId}/statements', {
          params: { path: { clientId }, query: { timeZone: sellerTimeZone() } },
          signal,
        }),
      ),
  });
}

/** One client's statement for a month, with its lines (`getClientStatement`). */
export function useClientStatement(clientId: string, month: string) {
  const api = useApi();
  return useQuery({
    queryKey: moneyKeys.statement(clientId, month),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/consignment/clients/{clientId}/statements/{month}', {
          params: { path: { clientId, month }, query: { timeZone: sellerTimeZone() } },
          signal,
        }),
      ),
  });
}

/** A sale's split (`getSaleSplit`). */
export function useSaleSplit(saleId: string) {
  const api = useApi();
  return useQuery({
    queryKey: moneyKeys.saleSplit(saleId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/consignment/sales/{saleId}/split', {
          params: { path: { saleId }, query: { timeZone: sellerTimeZone() } },
          signal,
        }),
      ),
  });
}

/**
 * Every read of the app is out of date after a change of money. The reads on screen are asked
 * again at once; the others are dropped, so a screen opened next waits for today's figures
 * instead of showing the ones from before the change for a moment.
 */
async function readAgain(queryClient: QueryClient): Promise<void> {
  queryClient.removeQueries({ type: 'inactive' });
  await queryClient.invalidateQueries();
}

/** What marking a statement paid sends, besides the statement it is for. */
export interface StatementPaymentForm {
  /** The day the seller paid the client, `2026-12-05`. */
  readonly paidOn: string;
  /** The total the seller saw; the payout is refused when the statement changed since. */
  readonly expectedTotal: Money;
  readonly note?: string;
}

/** A supplies purchase as the seller enters it. */
export interface SupplyPurchase {
  readonly incurredOn: string;
  /** The category the supplies log named (`SuppliesLog.category`). */
  readonly category: string;
  readonly description?: string;
  readonly amount: Money;
}

/**
 * The changes the money screens make. Each one throws an `ApiProblem` in the API's own words
 * when it is refused, and asks every read again when it worked (and after a refusal that says
 * the page is out of date, so the seller sees what changed).
 */
export function useMoneyActions() {
  const api = useApi();
  const queryClient = useQueryClient();

  return {
    newKey: newIdempotencyKey,

    /** Types the payout the marketplace showed for a sale's whole order (`setSaleSitePayout`). */
    async setSitePayout(saleId: string, payout: Money): Promise<void> {
      unwrap(
        await api.PUT('/v1/consignment/sales/{saleId}/site-payout', {
          params: { path: { saleId }, query: { timeZone: sellerTimeZone() } },
          body: { payout },
        }),
      );
      await readAgain(queryClient);
    },

    /** Forgets the payout typed for a sale: its lines go back to the estimate. */
    async clearSitePayout(saleId: string): Promise<void> {
      unwrap(
        await api.DELETE('/v1/consignment/sales/{saleId}/site-payout', {
          params: { path: { saleId } },
          headers: TYPED_REMOVAL,
        }),
      );
      await readAgain(queryClient);
    },

    /**
     * Marks a statement paid for the total shown (`payClientStatement`). `idempotencyKey` is
     * the same for a retry of the same payment, so it is paid once. A statement that changed
     * since it was shown is refused (`409`) and read again before the refusal is thrown.
     */
    async payStatement(
      clientId: string,
      month: string,
      payment: StatementPaymentForm,
      idempotencyKey: string,
    ): Promise<ClientStatement> {
      try {
        const paid = unwrap(
          await api.POST('/v1/consignment/clients/{clientId}/statements/{month}/payout', {
            params: { path: { clientId, month }, header: { 'Idempotency-Key': idempotencyKey } },
            body: {
              paidOn: payment.paidOn,
              timeZone: sellerTimeZone(),
              expectedTotal: payment.expectedTotal,
              ...(payment.note === undefined ? {} : { note: payment.note }),
            },
          }),
        );
        queryClient.setQueryData(moneyKeys.statement(clientId, month), paid);
        await readAgain(queryClient);
        return paid;
      } catch (problem) {
        await readAgain(queryClient);
        throw problem;
      }
    },

    /**
     * Corrects a paid statement's day, its note, or both, without undoing the payout
     * (`correctClientStatementPayout`). What is left out stays as it is; an empty note removes
     * the note. The amount paid cannot change here.
     */
    async correctPayout(
      clientId: string,
      month: string,
      change: { readonly paidOn?: string; readonly note?: string },
    ): Promise<ClientStatement> {
      const corrected = unwrap(
        await api.PATCH('/v1/consignment/clients/{clientId}/statements/{month}/payout', {
          params: { path: { clientId, month } },
          body: { ...change, timeZone: sellerTimeZone() },
        }),
      );
      queryClient.setQueryData(moneyKeys.statement(clientId, month), corrected);
      await readAgain(queryClient);
      return corrected;
    },

    /** Undoes a payout marked by mistake: the statement is open again. */
    async undoPayout(clientId: string, month: string): Promise<void> {
      try {
        unwrap(
          await api.DELETE('/v1/consignment/clients/{clientId}/statements/{month}/payout', {
            params: { path: { clientId, month } },
            headers: TYPED_REMOVAL,
          }),
        );
      } finally {
        await readAgain(queryClient);
      }
    },

    /** Records a supplies purchase as an expense under the log's category (`createExpense`). */
    async addSupply(purchase: SupplyPurchase, idempotencyKey: string): Promise<void> {
      unwrap(
        await api.POST('/v1/expenses', {
          params: { header: { 'Idempotency-Key': idempotencyKey } },
          body: {
            incurredOn: purchase.incurredOn,
            category: purchase.category,
            amount: purchase.amount,
            ...(purchase.description === undefined ? {} : { description: purchase.description }),
          },
        }),
      );
      await readAgain(queryClient);
    },

    /** Changes a supplies purchase she opened, under the log's category (`replaceExpense`). */
    async changeSupply(expenseId: string, purchase: SupplyPurchase): Promise<void> {
      unwrap(
        await api.PUT('/v1/expenses/{expenseId}', {
          params: { path: { expenseId } },
          body: {
            incurredOn: purchase.incurredOn,
            category: purchase.category,
            amount: purchase.amount,
            ...(purchase.description === undefined ? {} : { description: purchase.description }),
          },
        }),
      );
      await readAgain(queryClient);
    },

    /** Removes a supplies purchase recorded by mistake (`deleteExpense`). */
    async deleteSupply(expenseId: string): Promise<void> {
      unwrap(
        await api.DELETE('/v1/expenses/{expenseId}', {
          params: { path: { expenseId } },
          headers: TYPED_REMOVAL,
        }),
      );
      await readAgain(queryClient);
    },
  };
}
