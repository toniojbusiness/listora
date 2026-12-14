import {
  ACCOUNT_IMPORT_TASK,
  isAccountImportPayload,
  runAccountImport,
} from '@listora/account-import';

import type { WorkerFeature } from '../features.ts';

/**
 * The account import (`account_import`, docs/features/account-import.md): checks or loads a
 * copy of one account staged in the photo storage, which only the worker reaches. The operator
 * queues it with `admin import-copy`. A copy or an account that cannot be loaded is recorded as
 * refused and the job ends; only an outage is thrown, for the queue to try again.
 */
export const feature: WorkerFeature = {
  jobs: ({ db, storage, logger }) => ({
    tasks: {
      [ACCOUNT_IMPORT_TASK]: async (payload) => {
        if (!isAccountImportPayload(payload)) {
          logger.error({ task: ACCOUNT_IMPORT_TASK }, 'job with an invalid payload; dropping it');
          return;
        }
        await runAccountImport({ db, storage, logger }, payload);
      },
    },
  }),
};
