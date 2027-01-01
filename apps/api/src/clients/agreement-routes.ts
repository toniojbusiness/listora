import { inTransaction } from '@listora/db';
import { PRIVATE_CACHE_CONTROL, type ObjectStorage } from '@listora/storage';
import type { FastifyInstance } from 'fastify';

import { contractRoute, type RouteDependencies } from '../contract/routes.ts';
import { ApiError, notFound } from '../errors.ts';
import {
  agreementFile,
  agreementPageRows,
  agreementPageView,
  agreementView,
  AGREEMENT_UPLOAD_BODY_BYTES,
  deleteAgreementFiles,
  deleteAgreementRows,
  findAgreementPage,
  purgeAgreementFiles,
  replaceAgreement,
  storeAgreementPage,
} from './agreement.ts';
import { findClient, lockClient } from './repository.ts';

export interface ClientAgreementRouteDependencies extends RouteDependencies {
  /** Where the pages' files are kept, privately. */
  storage: ObjectStorage;
  /** The clock a page left unsaved is deleted by. */
  now: () => Date;
}

/**
 * A client's signed agreement (docs/features/clients.md, "The signed agreement"):
 * `getClientAgreement`, `addClientAgreementPage`, `getClientAgreementPage`,
 * `replaceClientAgreement`, `deleteClientAgreement`. Every one is a signed-in request of the
 * client's own account (`contractRoute`), another account's client is `404`, and every answer
 * is `Cache-Control: private, no-store`. Each change takes the client's row lock first.
 *
 * The routes are in a scope of their own, so only they take a body as large as a page, and a
 * body that is not JSON is refused without its text reaching the log.
 */
export function registerClientAgreementRoutes(
  app: FastifyInstance,
  deps: ClientAgreementRouteDependencies,
): void {
  void app.register((scope, _options, registered) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'string', bodyLimit: AGREEMENT_UPLOAD_BODY_BYTES },
      (_request, body, done) => {
        if (body === '') {
          done(null, undefined);
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(body as string);
        } catch {
          // The parser's own error quotes the body, which here is a page of the agreement.
          done(
            new ApiError(
              'invalid_request',
              "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
            ),
          );
          return;
        }
        done(null, parsed);
      },
    );
    scope.addHook('onSend', async (_request, reply) => {
      reply.header('cache-control', PRIVATE_CACHE_CONTROL);
    });
    registerRoutes(scope, deps);
    registered();
  });
}

function registerRoutes(app: FastifyInstance, deps: ClientAgreementRouteDependencies): void {
  contractRoute(app, deps, 'getClientAgreement', async ({ tenant, db, params }) => {
    const client = await findClient(db, tenant, params.clientId);
    if (!client) throw notFound('Client');
    return { status: 200, body: agreementView(await agreementPageRows(db, tenant, client.id)) };
  });

  contractRoute(
    app,
    deps,
    'addClientAgreementPage',
    async ({ tenant, db, params, body, request }) => {
      // Before the file is decoded, so a request for no client of the account costs nothing.
      if (!(await findClient(db, tenant, params.clientId))) throw notFound('Client');
      const file = await agreementFile(body.dataBase64);
      return inTransaction(db, async (trx) => {
        const client = await lockClient(trx, tenant, params.clientId);
        if (!client) throw notFound('Client');
        const row = await storeAgreementPage(trx, deps.storage, tenant, client.id, file, {
          now: deps.now(),
          log: request.log,
        });
        return { status: 201, body: agreementPageView(row) };
      });
    },
  );

  contractRoute(app, deps, 'getClientAgreementPage', async ({ tenant, db, params }) => {
    const page = await findAgreementPage(db, tenant, params.clientId, params.agreementPageId);
    if (!page) throw notFound('Agreement page');
    const bytes = await deps.storage.get(page.storage_key);
    if (bytes === undefined) throw notFound('Agreement page');
    return {
      status: 200,
      body: {
        id: page.id,
        contentType: page.content_type,
        byteSize: bytes.byteLength,
        sha256: page.sha256,
        dataBase64: Buffer.from(bytes).toString('base64'),
      },
    };
  });

  contractRoute(
    app,
    deps,
    'replaceClientAgreement',
    async ({ tenant, db, params, body, request }) => {
      const replaced = await inTransaction(db, async (trx) => {
        const client = await lockClient(trx, tenant, params.clientId);
        if (!client) throw notFound('Client');
        return replaceAgreement(trx, deps.storage, tenant, client.id, body.pageIds);
      });
      await deleteAgreementFiles(deps.storage, replaced.removedKeys, request.log);
      return { status: 200, body: agreementView(replaced.pages) };
    },
  );

  contractRoute(app, deps, 'deleteClientAgreement', async ({ tenant, db, params }) =>
    inTransaction(db, async (trx) => {
      const client = await lockClient(trx, tenant, params.clientId);
      if (!client) throw notFound('Client');
      await deleteAgreementRows(trx, tenant, client.id);
      // The files go before the commit: the agreement shows as removed only once they are.
      await purgeAgreementFiles(deps.storage, tenant, client.id);
      return { status: 204 };
    }),
  );
}
