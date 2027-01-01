// The gallery: every component of the design language on one page, drawn as a screen would
// draw it, with invented clients and items. The browser tests picture it in light and dark at
// three widths on Chromium and WebKit and scan it for accessibility (../gallery.spec.ts). It is
// never part of the app.
import { useState } from 'react';
import { Link } from 'react-router';

import {
  AppFrame,
  Avatar,
  Banner,
  BrightTag,
  Button,
  ButtonLink,
  CLIENT_COLORS,
  Card,
  CheckRow,
  Checkbox,
  Chip,
  ChoiceChips,
  ChoiceList,
  ClientColorPicker,
  ClientMark,
  CodeChip,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Fact,
  Facts,
  IconButton,
  IconTile,
  LinkCard,
  List,
  ListRow,
  LoadingState,
  Looptag,
  Money,
  MoneyField,
  Page,
  PhotoCard,
  PhotoWall,
  ProgressBar,
  RemovalDialog,
  Row,
  Section,
  SelectField,
  SideNavList,
  SideNavRow,
  SideNavSection,
  Spinner,
  Stack,
  Stamp,
  StampMark,
  StatusBadge,
  TagCard,
  TextArea,
  TextField,
  Thumbnail,
  Wordmark,
  avatarInitials,
  clientColorTitle,
  toast,
  type ClientColorName,
  type TableColumn,
} from '../../index.ts';
import './gallery.css';
import dress from './photos/dress.svg';
import jacket from './photos/jacket.svg';
import jeans from './photos/jeans.svg';
import skirt from './photos/skirt.svg';
import sweater from './photos/sweater.svg';
import top from './photos/top.svg';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' }) as const;

interface Client {
  readonly id: string;
  readonly number: number;
  readonly name: string;
  readonly letters: string;
  readonly color: ClientColorName;
}

// Invented people, as in the iPad's practice shop.
const CLIENTS: readonly Client[] = [
  { id: 'c1', number: 1, name: 'Jane Roe', letters: 'JR', color: 'coral' },
  { id: 'c2', number: 2, name: 'Sam Poe', letters: 'SP', color: 'teal' },
  { id: 'c3', number: 3, name: 'Max Vole', letters: 'MV', color: 'violet' },
  { id: 'c4', number: 4, name: 'Pat Nye', letters: 'PN', color: 'sunflower' },
  { id: 'c5', number: 5, name: 'Dee Wray', letters: 'DW', color: 'cobalt' },
  { id: 'c6', number: 6, name: 'Lou Oak', letters: 'LO', color: 'magenta' },
];

interface Item {
  readonly code: string;
  readonly title: string;
  readonly photo: string;
  readonly ratio: number;
  readonly price: number;
  readonly status: { readonly tone: string; readonly label: string };
  readonly daysLeft?: string;
  readonly sold?: boolean;
}

const ITEMS: readonly Item[] = [
  {
    code: 'JR001',
    title: 'Madewell Blue Denim Trucker Jacket Size M',
    photo: jacket,
    ratio: 0.8,
    price: 4800,
    status: { tone: 'neutral', label: 'Listed' },
    daysLeft: 'Due back 2 days ago',
  },
  {
    code: 'JR002',
    title: 'J.Crew Cream Navy Striped Breton Top Size S',
    photo: top,
    ratio: 1,
    price: 2800,
    status: { tone: 'success', label: 'Sold' },
    sold: true,
  },
  {
    code: 'JR003',
    title: 'Free People Rust Dotted Midi Dress Size S',
    photo: dress,
    ratio: 0.75,
    price: 6200,
    status: { tone: 'success', label: 'Sold' },
    sold: true,
  },
  {
    code: 'JR004',
    title: 'Levi’s Dark Wash 501 Straight Jeans Size 28x30',
    photo: jeans,
    ratio: 1.25,
    price: 5500,
    status: { tone: 'neutral', label: 'Ready to list' },
    daysLeft: '62 days left',
  },
  {
    code: 'JR008',
    title: 'Aritzia Sage Green Crew Neck Sweater Size S',
    photo: sweater,
    ratio: 0.8,
    price: 6400,
    status: { tone: 'action_needed', label: 'Action needed - finish on Vinted' },
  },
  {
    code: 'JR006',
    title: 'Reformation Black Slip Midi Dress Size 4',
    photo: skirt,
    ratio: 0.92,
    price: 16800,
    status: { tone: 'failed', label: 'Delist failed - Retry' },
  },
];

const STATUSES = [
  { tone: 'success', label: 'Active (confirmed by eBay)' },
  { tone: 'in_progress', label: 'Delisting... retry 2 of 6' },
  { tone: 'checking', label: 'Checking...' },
  { tone: 'failed', label: 'Delist failed - Retry', detail: 'Depop says the listing is gone.' },
  { tone: 'action_needed', label: 'Action needed - delist on Poshmark' },
  { tone: 'neutral', label: 'Draft' },
] as const;

interface Line {
  readonly code: string;
  readonly title: string;
  readonly soldFor: number;
  readonly fees: number;
  readonly share: number;
}

const LINES: readonly Line[] = [
  {
    code: 'JR002',
    title: 'J.Crew Cream Navy Striped Breton Top',
    soldFor: 2800,
    fees: -310,
    share: 996,
  },
  {
    code: 'JR003',
    title: 'Free People Rust Dotted Midi Dress',
    soldFor: 6200,
    fees: -685,
    share: 2206,
  },
  {
    code: 'JR006',
    title: 'Reformation Black Slip Midi Dress',
    soldFor: 16800,
    fees: -1730,
    share: 9042,
  },
];

const LINE_COLUMNS: readonly TableColumn<Line>[] = [
  {
    id: 'code',
    header: 'Code',
    rowHeader: true,
    sortable: true,
    cell: (line) => <CodeChip code={line.code} color="coral" />,
  },
  { id: 'title', header: 'Item', cell: (line) => line.title },
  {
    id: 'soldFor',
    header: 'Sold for',
    align: 'end',
    sortable: true,
    cell: (line) => <Money amount={usd(line.soldFor)} size="inherit" />,
  },
  {
    id: 'fees',
    header: 'Fees',
    align: 'end',
    cell: (line) => <Money amount={usd(line.fees)} size="inherit" tone="secondary" />,
  },
  {
    id: 'share',
    header: 'Her share',
    align: 'end',
    cell: (line) => <Money amount={usd(line.share)} />,
  },
];

function Sidebar() {
  return (
    <>
      <SideNavList>
        <SideNavRow to="/today" label="Today" icon="today" />
        <SideNavRow
          to="/inventory"
          label="Inventory"
          icon="inventory"
          badge={{ count: 2, label: 'need you' }}
        />
        <SideNavRow to="/sales" label="Sales" icon="sales" />
        <SideNavRow to="/money" label="Money" icon="money" />
        <SideNavRow to="/updates" label="Client updates" icon="updates" />
        <SideNavRow to="/backups" label="Backups" icon="backups" />
        <SideNavRow to="/reports" label="Reports" icon="reports" />
      </SideNavList>
      <SideNavSection title="Clients">
        <SideNavRow
          to="/clients"
          end
          label="Everyone"
          mark={<ClientMark color={null} icon="everyone" size="row" />}
        />
        {CLIENTS.map((client) => (
          <SideNavRow
            key={client.id}
            to={client.id === 'c1' ? '/' : `/clients/${client.id}`}
            end
            label={`Client ${String(client.number)}`}
            mark={<ClientMark color={client.color} letters={client.letters} size="row" />}
          />
        ))}
        <SideNavRow
          to="/clients/own"
          label="My own"
          mark={<ClientMark color={null} icon="own" size="row" />}
        />
        <SideNavRow
          to="/clients/unsorted"
          label="To sort"
          mark={<ClientMark color={null} icon="toSort" size="row" />}
        />
      </SideNavSection>
    </>
  );
}

function ClientDetails({ onEdit }: { readonly onEdit: () => void }) {
  return (
    <Card padding="lg">
      <Stack>
        <Facts>
          <Fact icon="updates" label="Updates">
            Every week
          </Fact>
          <Fact icon="payout" label="Paid by">
            Venmo @jane-roe
          </Fact>
          <Fact icon="phone" label="Phone">
            +1 (555) 010-0142
          </Fact>
          <Fact icon="mail" label="Email">
            jane.roe@example.com
          </Fact>
          <Fact icon="code" label="Next code">
            JR011
          </Fact>
        </Facts>
        <Row>
          <Button onClick={onEdit}>Edit client</Button>
          <Button variant="tertiary">Check codes</Button>
        </Row>
      </Stack>
    </Card>
  );
}

function ItemTags({ item }: { readonly item: Item }) {
  return (
    <>
      <CodeChip code={item.code} color="coral" />
      <BrightTag ink>
        <Money amount={usd(item.price)} size="inherit" />
      </BrightTag>
      {item.sold === true ? (
        <BrightTag tone="success" icon="check">
          Sold
        </BrightTag>
      ) : (
        <BrightTag>{item.status.label}</BrightTag>
      )}
      {item.daysLeft === undefined ? null : (
        <BrightTag icon="clock" tone={item.daysLeft.startsWith('Due back') ? 'warning' : undefined}>
          {item.daysLeft}
        </BrightTag>
      )}
    </>
  );
}

function Items() {
  const [view, setView] = useState<'wall' | 'list'>('wall');
  return (
    <Section
      title="Items"
      detail="The wall deals each card to the shortest column, as on the iPad."
      action={
        <ChoiceChips
          label="Show items as"
          hideLabel
          options={[
            { value: 'wall', label: 'Wall' },
            { value: 'list', label: 'List' },
          ]}
          value={view}
          onChange={setView}
        />
      }
    >
      {view === 'wall' ? (
        <PhotoWall
          label="Client 1’s items"
          items={ITEMS}
          itemKey={(item) => item.code}
          heightRatio={(item) => 1 / item.ratio + 0.35}
        >
          {(item) => (
            <PhotoCard
              title={item.title}
              to={`/items/${item.code}`}
              photoUrl={item.photo}
              aspectRatio={item.ratio}
              clientColor="coral"
              tags={<ItemTags item={item} />}
              overlay={
                item.status.tone === 'failed' ? (
                  <StatusBadge status={{ tone: 'failed', label: 'Needs you' }} />
                ) : undefined
              }
            />
          )}
        </PhotoWall>
      ) : (
        <Card>
          <List label="Client 1’s items">
            {ITEMS.map((item) => (
              <ListRow
                key={item.code}
                title={item.title}
                to={`/items/${item.code}`}
                leading={<Thumbnail src={item.photo} />}
                above={<CodeChip code={item.code} color="coral" />}
                trailing={
                  <>
                    <Money amount={usd(item.price)} />
                    <StatusBadge variant="inline" status={item.status} />
                  </>
                }
              />
            ))}
          </List>
        </Card>
      )}
    </Section>
  );
}

function ItemList() {
  return (
    <Section title="A ruled list" detail="Rows with a photo, a code, and what ends the row.">
      <Card>
        <List label="Sold items">
          {ITEMS.slice(0, 3).map((item) => (
            <ListRow
              key={item.code}
              title={item.title}
              to={`/items/${item.code}`}
              leading={<Thumbnail src={item.photo} />}
              above={<CodeChip code={item.code} color="coral" />}
              subtitle="Sold on Depop"
              trailing={
                <>
                  <Money amount={usd(item.price)} />
                  <StatusBadge variant="inline" status={item.status} />
                </>
              }
            />
          ))}
          <ListRow
            title="An item with no photo yet"
            leading={<Thumbnail src={undefined} />}
            above={<CodeChip code="LST-0042" color={null} />}
            subtitle="My own"
            trailing={<Button variant="tertiary">Undo</Button>}
          />
        </List>
      </Card>
    </Section>
  );
}

function MoneySection() {
  const [sort, setSort] = useState<{
    column: string;
    direction: 'ascending' | 'descending';
  }>({ column: 'code', direction: 'ascending' });
  return (
    <Section
      title="Money"
      detail="Fees are estimated from Depop’s published fees until it reports them."
    >
      <Card padding="lg">
        <Stack>
          <Row justify="between" align="baseline">
            <span className="ds-type-title3">This statement</span>
            <Money amount={usd(12244)} size="priceLarge" tone="brand" />
          </Row>
          <Facts layout="split">
            <Fact label="Sale price">
              <Money amount={usd(15200)} />
            </Fact>
            <Fact label="Transaction fee" note="Estimated">
              <Money amount={usd(-547)} />
            </Fact>
            <Fact label="Payout (estimated)" rule>
              <Money amount={usd(14653)} />
            </Fact>
          </Facts>
        </Stack>
      </Card>
      <DataTable
        caption="Statement for Client 1"
        columns={LINE_COLUMNS}
        rows={LINES}
        rowKey={(line) => line.code}
        sort={sort}
        onSort={(column) => {
          setSort({
            column,
            direction:
              sort.column === column && sort.direction === 'ascending' ? 'descending' : 'ascending',
          });
        }}
        totals={{
          soldFor: <Money amount={usd(25800)} />,
          fees: <Money amount={usd(-2725)} />,
          share: <Money amount={usd(12244)} />,
        }}
        totalsLabel="Total"
      />
    </Section>
  );
}

function Buttons() {
  return (
    <Section title="Buttons">
      <Card padding="lg">
        <Stack>
          <Row>
            <Button variant="primary" icon="shipped">
              Mark shipped
            </Button>
            <Button>Edit details</Button>
            <Button variant="destructive" icon="delete">
              Delete photo
            </Button>
            <Button variant="tertiary">Check codes</Button>
            <Button variant="destructiveText">Cancel sale</Button>
          </Row>
          <Row>
            <Button variant="primary" loading>
              Mark paid
            </Button>
            <Button loading>Saving</Button>
            <Button variant="primary" disabled>
              Save
            </Button>
            <Button disabled>Edit</Button>
            <IconButton icon="plus" label="Add a client" variant="outlined" />
            <IconButton icon="refresh" label="Check again" />
            <Spinner label="Checking the marketplace" />
          </Row>
          <Button variant="primary" size="large" fullWidth icon="shipped">
            Mark shipped
          </Button>
          <ButtonLink to="/sales/s1" size="large" fullWidth>
            Open sale
          </ButtonLink>
        </Stack>
      </Card>
    </Section>
  );
}

function Fields() {
  const [name, setName] = useState('Jane Roe');
  const [letters, setLetters] = useState('SP');
  const [payout, setPayout] = useState<number | null>(14653);
  const [cadence, setCadence] = useState<'weekly' | 'payday'>('weekly');
  const [color, setColor] = useState<ClientColorName>('coral');
  const [sold, setSold] = useState(true);
  return (
    <Section title="Form fields">
      <Card padding="lg">
        <Stack gap="lg">
          <TextField
            label="Name"
            value={name}
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <TextField
            label="Code letters"
            value={letters}
            autoComplete="off"
            error="Client 2 already uses SP. Add a letter to tell them apart."
            onChange={(event) => {
              setLetters(event.target.value);
            }}
          />
          <TextField label="Search" type="search" icon="search" placeholder="A title or a code" />
          <MoneyField
            label="Payout"
            hint="What the site paid out for this sale."
            value={payout}
            onChange={setPayout}
          />
          <SelectField label="Paid by" defaultValue="venmo">
            <option value="venmo">Venmo</option>
            <option value="zelle">Zelle</option>
            <option value="check">Check</option>
          </SelectField>
          <TextArea label="Note" hint="Only you see this." defaultValue="Call before a pickup." />
          <ChoiceChips
            label="Updates"
            hint="When they want to hear how their items are doing."
            options={[
              { value: 'weekly', label: 'Every week' },
              { value: 'payday', label: 'Before payday' },
            ]}
            value={cadence}
            onChange={setCadence}
          />
          <ClientColorPicker
            label="Color"
            hint="Marks this client’s items everywhere. You can change it any time."
            value={color}
            onChange={setColor}
          />
          <Checkbox
            label="Include sold items"
            detail="They stay on the list, marked Sold."
            checked={sold}
            onChange={(event) => {
              setSold(event.target.checked);
            }}
          />
        </Stack>
      </Card>
    </Section>
  );
}

function Statuses() {
  return (
    <Section title="Status, tags, and marks" detail="A status is the server’s words, in full.">
      <Card padding="lg">
        <Stack gap="lg">
          <Row>
            {STATUSES.map((status) => (
              <StatusBadge key={status.tone} status={status} showDetail />
            ))}
          </Row>
          <Row gap="md">
            {STATUSES.map((status) => (
              <StatusBadge key={status.tone} variant="inline" status={status} />
            ))}
          </Row>
          <Row gap="xs">
            {CLIENT_COLORS.map((name, index) => (
              <CodeChip
                key={name}
                code={`${clientColorTitle(name).slice(0, 2).toUpperCase()}${String(index + 1).padStart(3, '0')}`}
                color={name}
              />
            ))}
            <CodeChip code="LST-0042" color={null} />
          </Row>
          <Row gap="xs">
            <BrightTag ink>$48.00</BrightTag>
            <BrightTag icon="clock">62 days left</BrightTag>
            <BrightTag icon="clock" tone="warning">
              12 days left
            </BrightTag>
            <BrightTag icon="check" tone="success">
              Sold
            </BrightTag>
            <BrightTag tone="danger">Needs you</BrightTag>
            <BrightTag tone="info">Posting</BrightTag>
            <Stamp>Soon</Stamp>
            <Stamp tone="danger">Urgent</Stamp>
          </Row>
          <Row>
            {CLIENTS.map((client) => (
              <ClientMark
                key={client.id}
                color={client.color}
                letters={client.letters}
                size="row"
              />
            ))}
            <ClientMark color={null} icon="everyone" size="row" />
            <ClientMark color="emerald" letters="MWM" size="row" />
            <ClientMark color="cobalt" letters="WMWM" size="row" />
            <ClientMark color="violet" letters="MWM" size="large" />
            <ClientMark color="magenta" letters="WMWM" size="large" />
            <ClientMark color="lime" letters="QZ" size="large" />
            <ClientMark color={null} icon="own" size="large" />
            <ClientMark color="sky" />
            <ClientMark color="tangerine" />
            <Looptag size={44} />
          </Row>
        </Stack>
      </Card>
    </Section>
  );
}

function States() {
  const [dismissed, setDismissed] = useState(false);
  return (
    <Section title="States" detail="Waiting, nothing yet, something went wrong, and banners.">
      <Stack gap="lg">
        <Banner tone="info">Fees are estimated until Depop reports them.</Banner>
        <Banner
          tone="success"
          title="Marked as paid"
          action={<Button variant="tertiary">Undo</Button>}
        >
          Client 1 was paid $122.44.
        </Banner>
        {dismissed ? null : (
          <Banner
            tone="warning"
            title="2 items are due back"
            onDismiss={() => {
              setDismissed(true);
            }}
          >
            Their 90 days ran out. Give them back or ask to keep selling.
          </Banner>
        )}
        <Banner tone="neutral">Posting stays on the iPad.</Banner>
        <Card padding="lg">
          <LoadingState label="Loading the items" count={2} />
        </Card>
        <LoadingState label="Loading the wall" shape="wall" count={3} />
        <Card padding="lg">
          <EmptyState
            title="No clients yet"
            detail="Add the first person you sell for, and their items get their own codes and color."
            steps={['Add a client', 'Choose their code letters', 'Add their items']}
            action={
              <Button variant="primary" icon="plus">
                Add a client
              </Button>
            }
            icon="everyone"
          />
        </Card>
        <ErrorState
          problem={new Error('The gallery shows the words of a failure.')}
          onRetry={() => {
            toast('Trying again');
          }}
        />
      </Stack>
    </Section>
  );
}

function TypeScale() {
  return (
    <Section
      title="Type"
      detail="Fraunces for headings and prices; the system’s font for everything read."
    >
      <Card padding="lg">
        <Stack gap="sm">
          <span className="ds-type-large-title">Large title 34</span>
          <span className="ds-type-title">Title 22</span>
          <span className="ds-type-title3">Title 3, a card’s heading</span>
          <span className="ds-type-headline">Headline, a row’s title</span>
          <span className="ds-type-body">Body, what you read</span>
          <span className="ds-type-subheadline ds-text-secondary">
            Subheadline, a row’s second line
          </span>
          <span className="ds-type-footnote ds-text-secondary">Footnote, a hint under a field</span>
          <span className="ds-type-sku">LST-0042, a code as printed on a tag</span>
          <span className="ds-type-eyebrow ds-text-secondary">Eyebrow, a section’s heading</span>
          <span className="ds-type-price">$48.00</span>
        </Stack>
      </Card>
    </Section>
  );
}

function DayCards() {
  return (
    <Section
      title="The day’s cards"
      detail="A tag lying on its side, for a screen’s few most important things."
    >
      <Stack>
        <TagCard>
          <div className="gallery-media">
            <Thumbnail src={top} />
            <Stack gap="xs">
              <Row gap="xs">
                <Stamp>Soon</Stamp>
                <Chip emphasis="muted" icon="calendar">
                  Sold Nov 8
                </Chip>
              </Row>
              <span className="ds-type-headline">
                Ship J.Crew Cream Navy Striped Breton Top Size S
              </span>
              <span className="ds-type-subheadline ds-text-secondary">Sold on Depop</span>
              <ButtonLink to="/sales/s1" fullWidth>
                Open the sale
              </ButtonLink>
            </Stack>
          </div>
        </TagCard>
        <TagCard>
          <div className="gallery-media">
            <StampMark icon="link" tone="warning" />
            <Stack gap="xs">
              <Row gap="xs">
                <Stamp tone="danger">Urgent</Stamp>
              </Row>
              <span className="ds-type-headline">Link Poshmark again</span>
              <span className="ds-type-subheadline ds-text-secondary">
                Its sign-in ran out on the iPad, so nothing can be posted or ended there.
              </span>
            </Stack>
          </div>
        </TagCard>
      </Stack>
    </Section>
  );
}

function LinkCards() {
  return (
    <Section title="Cards that open" detail="Each card is one link, named by its title.">
      <div className="gallery-cards">
        {CLIENTS.slice(0, 3).map((client) => (
          <LinkCard
            key={client.id}
            to={`/pickups/${client.id}`}
            title={`Pickup of Dec ${String(client.number + 1)}`}
            subtitle={`Client ${String(client.number)}`}
            leading={<ClientMark color={client.color} letters={client.letters} size="large" />}
            trailing={<BrightTag icon="clock">62 days left</BrightTag>}
          >
            <Section title={`Client ${String(client.number)}’s items`} headingLevel={3}>
              <span className="ds-type-subheadline ds-text-secondary">6 items, 2 sold</span>
              <ProgressBar value={2} total={6} label="2 of 6 items sold" />
            </Section>
          </LinkCard>
        ))}
      </div>
    </Section>
  );
}

function Marks() {
  return (
    <Section title="Chips, pictures, and stamped marks">
      <Card padding="lg">
        <Stack gap="lg">
          <Row gap="xs">
            <Chip>Front</Chip>
            <Chip emphasis="prominent">Cover</Chip>
            <Chip emphasis="muted" icon="store">
              You finish each step on Vinted
            </Chip>
          </Row>
          <Row>
            <Avatar initials={avatarInitials(['Practice Seller'])} size="toolbar" />
            <Avatar initials={avatarInitials([null, 'seller@listora.test'])} />
            <Avatar initials="" />
            <Avatar initials="JR" color="coral" />
            <Avatar initials="SP" color="teal" size="toolbar" />
            <Avatar initials="PS" size="large" />
            <Avatar initials="MV" color="violet" size="large" />
            <Avatar initials="WMWM" color="sky" />
            <Avatar initials="MWM" color="lime" size="toolbar" />
          </Row>
          <Row>
            <IconTile icon="mail" />
            <IconTile icon="spreadsheet" tone="info" />
            <IconTile letters="eB" tone="brand" />
            <IconTile icon="success" tone="success" size="card" />
          </Row>
          <Stack gap="xs">
            <span className="ds-type-subheadline">3 of 8 items sold</span>
            <ProgressBar value={3} total={8} label="3 of 8 items sold" />
            <ProgressBar value={8} total={8} label="8 of 8 items paid" tone="success" />
          </Stack>
          <Row gap="md">
            <StampMark icon="link" />
            <StampMark letters="eB" tone="info" />
            <StampMark icon="document" tone="neutral" />
            <StampMark icon="success" tone="success" />
            <StampMark letters="P" tone="danger" size="hero" />
          </Row>
        </Stack>
      </Card>
    </Section>
  );
}

function Choosing() {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(['JR004']));
  const [target, setTarget] = useState<string | null>(null);
  const loose = ITEMS.slice(3, 6);
  return (
    <Section title="Choosing" detail="Several of many, then one of several.">
      <Card>
        <Row justify="between">
          <span className="ds-type-emphasis">{`${String(ticked.size)} selected`}</span>
          <Button
            variant="tertiary"
            onClick={() => {
              setTicked(new Set(loose.map((item) => item.code)));
            }}
          >
            Select all
          </Button>
        </Row>
        <List label="Items to sort">
          {loose.map((item) => (
            <CheckRow
              key={item.code}
              title={item.title}
              checked={ticked.has(item.code)}
              onChange={(checked) => {
                const next = new Set(ticked);
                if (checked) next.add(item.code);
                else next.delete(item.code);
                setTicked(next);
              }}
              leading={<Thumbnail src={item.photo} />}
              trailing={
                <>
                  <Money amount={usd(item.price)} />
                  <StatusBadge variant="inline" status={item.status} />
                </>
              }
            />
          ))}
        </List>
      </Card>
      <ChoiceList
        label="Move to"
        hint="The items take that client’s next codes."
        options={[
          ...CLIENTS.slice(0, 2).map((client) => ({
            value: client.id,
            title: `Client ${String(client.number)}`,
            subtitle: client.name,
            leading: <ClientMark color={client.color} letters={client.letters} size="large" />,
          })),
          {
            value: 'own',
            title: 'My own',
            leading: <ClientMark color={null} icon="own" size="large" />,
          },
        ]}
        value={target}
        onChange={setTarget}
      />
    </Section>
  );
}

function EditDialog({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const [color, setColor] = useState<ClientColorName>('coral');
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Client 1"
      actions={
        <>
          <Button variant="tertiary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onClose();
              toast('Client 1 saved', { tone: 'success' });
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <TextField label="Name" defaultValue="Jane Roe" autoComplete="off" />
      <TextField
        label="Code letters"
        defaultValue="JR"
        autoComplete="off"
        hint="Codes will read JR001, JR002, and so on."
      />
      <ClientColorPicker
        label="Color"
        hint="Marks this client’s items everywhere."
        value={color}
        onChange={setColor}
      />
      <TextField label="Phone" type="tel" defaultValue="+1 (555) 010-0142" autoComplete="off" />
    </Dialog>
  );
}

export function Gallery() {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  return (
    <AppFrame
      brand={
        <Link to="/">
          <Wordmark />
        </Link>
      }
      nav={<Sidebar />}
      foot={
        <>
          <span className="ds-type-footnote ds-text-secondary">seller@listora.test</span>
          <Button>Sign out</Button>
        </>
      }
    >
      <Page
        title="Client 1 - Jane Roe - JR"
        subtitle="10 items"
        lead={<ClientMark color="coral" letters="JR" size="large" />}
        back={{ to: '/clients', label: 'Everyone' }}
        actions={
          <>
            <Button
              onClick={() => {
                toast('Copied');
              }}
            >
              Show a toast
            </Button>
            <Button
              variant="destructiveText"
              onClick={() => {
                setConfirming(true);
              }}
            >
              Delete client
            </Button>
          </>
        }
      >
        <ClientDetails
          onEdit={() => {
            setEditing(true);
          }}
        />
        <Items />
        <DayCards />
        <ItemList />
        <Choosing />
        <MoneySection />
        <Buttons />
        <Fields />
        <LinkCards />
        <Statuses />
        <Marks />
        <States />
        <TypeScale />
      </Page>
      <EditDialog
        open={editing}
        onClose={() => {
          setEditing(false);
        }}
      />
      <RemovalDialog
        open={confirming}
        title="Delete Client 1?"
        message="Client 1 has no items, so no item changes. Their details leave Listora for good. Nothing changes on your shops."
        confirmLabel="Delete client"
        keepLabel="Keep the client"
        onConfirm={() => {
          setConfirming(false);
          toast('Client 1 deleted', {
            action: {
              label: 'Undo',
              onAction: () => {
                toast('Client 1 is back', { tone: 'success' });
              },
            },
          });
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </AppFrame>
  );
}
