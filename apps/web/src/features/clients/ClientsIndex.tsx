import { Navigate } from 'react-router';

import { EVERYONE_PATH } from './paths.ts';

/** `/clients` is Everyone: the address is put right, so Back does not come back here. */
export function ClientsIndex() {
  return <Navigate to={EVERYONE_PATH} replace />;
}
