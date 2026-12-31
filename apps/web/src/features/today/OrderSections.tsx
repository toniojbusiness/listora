// The sold orders on Today by where they stand: To Pack, To Ship, and Completed, one short row
// each with its buttons, so many can be worked through without opening one; and, apart from them,
// the marketplace issues (docs/features/today.md, "Sold items" and "Marketplace issues").
import type { components } from '@listora/api-contract/types';
import { useId, useState } from 'react';
import { Link } from 'react-router';

import {
  Button,
  ButtonLink,
  Card,
  Money,
  Section,
  StatusBadge,
  Thumbnail,
} from '../../design/index.ts';
import { OrderButtons } from '../../frame/orders/OrderButtons.tsx';
import { orderItemName, orderName, shopName, whereToFind } from '../../frame/orders/order-words.ts';
import { RetryButton } from '../../frame/orders/RetryButton.tsx';
import { momentDay } from './dates.ts';
import { itemPath, salePath } from './destinations.ts';

type Schemas = components['schemas'];
export type TodayOrder = Schemas['TodayOrder'];
export type TodayOrders = Schemas['TodayOrders'];
export type TodayIssue = Schemas['TodayIssue'];

/** "Denim jacket · M"; a bundle's row lists each of its items under it. */
function orderTitle(order: TodayOrder): string {
  const [only] = order.items;
  if (order.items.length !== 1 || only?.sizeLabel === undefined) return orderName(order.items);
  // The size stays with the last word, so a line never starts with it.
  return `${orderItemName(only)}\u00a0·\u00a0${only.sizeLabel}`;
}

function OrderRow({ order }: { readonly order: TodayOrder }) {
  const [first] = order.items;
  const name = orderName(order.items);
  return (
    <li className="today-order">
      <Thumbnail src={first?.thumbnailUrl} size="small" />
      <div className="today-order-words">
        <Link to={salePath(order.saleId)} className="today-order-title">
          {orderTitle(order)}
        </Link>
        {order.items.map((item) => (
          <span key={item.id} className="today-order-line ds-type-code">
            {order.items.length === 1
              ? whereToFind(item)
              : `${whereToFind(item)} · ${orderItemName(item)}${
                  item.sizeLabel === undefined ? '' : ` · ${item.sizeLabel}`
                }`}
          </span>
        ))}
        <span className="today-order-line">
          <span>
            {`${shopName(order.marketplace)} · Sold ${momentDay(order.soldAt)} · `}
            <Money amount={order.salePrice} size="inherit" />
          </span>
        </span>
        <span className="today-order-line">
          <StatusBadge status={order.fulfillment.statusDisplay} />
          {order.shipBy === undefined || order.fulfillment.stage === 'completed' ? null : (
            <span>{`Ship by ${momentDay(order.shipBy, { weekday: true })}`}</span>
          )}
        </span>
      </div>
      <div className="today-order-actions">
        <OrderButtons saleId={order.saleId} name={name} fulfillment={order.fulfillment} />
      </div>
    </li>
  );
}

function OrderList({
  label,
  orders,
}: {
  readonly label: string;
  readonly orders: readonly TodayOrder[];
}) {
  return (
    <Card>
      <ul className="today-orders" aria-label={label}>
        {orders.map((order) => (
          <OrderRow key={order.saleId} order={order} />
        ))}
      </ul>
    </Card>
  );
}

/** To Pack and To Ship; a section with no order in it is left out. */
export function OpenOrders({ orders }: { readonly orders: TodayOrders }) {
  const sections = [
    { title: 'To Pack', orders: orders.toPack },
    { title: 'To Ship', orders: orders.toShip },
  ].filter((section) => section.orders.length > 0);
  return (
    <>
      {sections.map((section) => (
        <Section key={section.title} title={`${section.title} (${String(section.orders.length)})`}>
          <OrderList label={section.title} orders={section.orders} />
        </Section>
      ))}
    </>
  );
}

/** What shipped within the day, folded away: Sales keeps every order. */
export function CompletedOrders({ orders }: { readonly orders: readonly TodayOrder[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (orders.length === 0) return null;
  return (
    <Section
      title={`Completed (${String(orders.length)})`}
      detail="Shipped in the last day. Every order stays in Sales."
      action={
        <Button
          variant="tertiary"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={open ? 'Hide completed orders' : 'Show completed orders'}
          onClick={() => {
            setOpen((shown) => !shown);
          }}
        >
          {open ? 'Hide' : 'Show'}
        </Button>
      }
    >
      <div id={listId} hidden={!open}>
        {open ? <OrderList label="Completed" orders={orders} /> : null}
      </div>
    </Section>
  );
}

/** One listing still for sale after its item sold: what, where, and Retry. */
function IssueRow({ issue }: { readonly issue: TodayIssue }) {
  const item = orderItemName(issue.item);
  return (
    <li className="today-order">
      <Thumbnail src={issue.item.thumbnailUrl} size="small" />
      <div className="today-order-words">
        <span className="today-order-title">{`${item}: ${issue.title}`}</span>
        <span className="today-order-line">{issue.detail}</span>
        <span className="today-order-line">
          <StatusBadge status={issue.statusDisplay} />
        </span>
      </div>
      <div className="today-order-actions">
        {issue.action === 'retry' && issue.operationId !== undefined ? (
          <RetryButton
            operationId={issue.operationId}
            about={`${item} on ${shopName(issue.marketplace)}`}
          />
        ) : (
          <ButtonLink to={itemPath(issue.item.id)} aria-label={`Open item: ${item}`}>
            Open item
          </ButtonLink>
        )}
      </div>
    </li>
  );
}

export function MarketplaceIssues({ issues }: { readonly issues: readonly TodayIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <Section
      title={`Marketplace Issues (${String(issues.length)})`}
      detail="These listings are still for sale. You can pack and ship as usual."
    >
      <Card>
        <ul className="today-orders" aria-label="Marketplace Issues">
          {issues.map((issue) => (
            <IssueRow key={issue.id} issue={issue} />
          ))}
        </ul>
      </Card>
    </Section>
  );
}
