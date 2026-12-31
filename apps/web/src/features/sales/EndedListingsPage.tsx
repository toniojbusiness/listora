// The listings Listora ended by itself after a sale (docs/features/auto-delist.md, "The history
// of removals"): what became of each, where, when, and why it was the one to end. Every sentence
// is the server's.
import { useInfiniteQuery } from '@tanstack/react-query';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Button,
  EmptyState,
  ErrorState,
  Icon,
  List,
  ListRow,
  LoadingState,
  Page,
  Stack,
  type IconName,
} from '../../design/index.ts';
import { timestamp } from './words.ts';

const BACK = { to: '/sales', label: 'Sales' } as const;
const PAGE_SIZE = 25;

/** Only a listing the shop, or she, confirmed ended looks done. */
const OUTCOME_ICONS: Readonly<Record<string, IconName | undefined>> = {
  succeeded: 'success',
  failed: 'failed',
  waiting: 'actionNeeded',
  in_progress: 'inProgress',
};

export function EndedListingsPage() {
  const api = useApi();
  const removals = useInfiniteQuery({
    queryKey: ['sales', 'removals'],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      unwrap(
        await api.GET('/v1/activity/removals', {
          params: {
            query: { limit: PAGE_SIZE, ...(pageParam === undefined ? {} : { cursor: pageParam }) },
          },
          signal,
        }),
      ),
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = removals.data?.pages.flatMap((page) => page.data) ?? [];
  let body;
  if (removals.isPending) {
    body = <LoadingState label="Loading the ended listings" shape="rows" />;
  } else if (removals.isError && rows.length === 0) {
    body = <ErrorState problem={removals.error} onRetry={() => void removals.refetch()} />;
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        icon="tag"
        title="Nothing ended yet"
        detail="When an item sells, Listora ends its listings on your other shops and keeps a line about each here."
      />
    );
  } else {
    body = (
      <Stack gap="sm">
        <List label="Ended listings">
          {rows.map((entry) => {
            const outcome: string = entry.outcome;
            const icon =
              (Object.hasOwn(OUTCOME_ICONS, outcome) ? OUTCOME_ICONS[outcome] : undefined) ??
              'info';
            return (
              <ListRow
                key={entry.id}
                title={entry.title}
                {...(entry.itemId === undefined
                  ? {}
                  : { to: `/items/${encodeURIComponent(entry.itemId)}` })}
                leading={<Icon name={icon} size={20} />}
                subtitle={entry.detail}
                trailing={<span className="sales-quiet-line">{timestamp(entry.at)}</span>}
              />
            );
          })}
        </List>
        {removals.hasNextPage ? (
          <div>
            <Button
              loading={removals.isFetchingNextPage}
              onClick={() => void removals.fetchNextPage()}
            >
              Show older ones
            </Button>
          </div>
        ) : null}
      </Stack>
    );
  }
  return (
    <Page
      title="Ended after a sale"
      back={BACK}
      width="readable"
      subtitle="Listings Listora ended on your other shops because the item sold."
    >
      {body}
    </Page>
  );
}
