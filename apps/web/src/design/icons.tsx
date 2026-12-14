// The icons, named once. A screen asks for `money` or `camera` and never for a file or for a
// shape of the icon set, so the set can change in this one place. They are Lucide's (ISC
// license), bundled with the app: nothing is loaded from anyone else. SF Symbols are Apple's and
// may not ship on the web, so each name here is the nearest shape to the iPad's symbol.
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  Bell,
  Calendar,
  CalendarDays,
  Camera,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleDollarSign,
  Clock,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Hash,
  Image,
  ImageOff,
  Inbox,
  Info,
  LayoutGrid,
  Link,
  List,
  ListChecks,
  ListFilter,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessageSquareText,
  OctagonAlert,
  Package,
  PackageCheck,
  Pencil,
  Phone,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shirt,
  Store,
  Sun,
  Tag,
  Trash2,
  TriangleAlert,
  Undo2,
  User,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';

/**
 * Every icon the app draws, by what it means. A side-list row takes one of these as its `icon`
 * (`icon: icons.money` in a feature's `nav`); everything else draws one with `<Icon name>`.
 */
export const icons = {
  // The areas of the side list.
  today: Sun,
  inventory: Shirt,
  add: Camera,
  tasks: ListChecks,
  sales: CircleDollarSign,
  money: Wallet,
  updates: Send,
  pickups: CalendarDays,
  backups: Archive,
  reports: ChartNoAxesColumn,
  settings: Settings,
  // Whose items: every client together, the seller's own, the ones not sorted yet.
  everyone: Users,
  own: User,
  toSort: Inbox,
  // Actions.
  plus: Plus,
  edit: Pencil,
  delete: Trash2,
  copy: Copy,
  download: Download,
  print: Printer,
  search: Search,
  filter: ListFilter,
  refresh: RefreshCw,
  undo: Undo2,
  close: X,
  check: Check,
  back: ArrowLeft,
  menu: Menu,
  more: Ellipsis,
  external: ExternalLink,
  signOut: LogOut,
  show: Eye,
  hide: EyeOff,
  // Ways to look at a list, and its order.
  wall: LayoutGrid,
  list: List,
  sort: ArrowUpDown,
  sortAscending: ArrowUp,
  sortDescending: ArrowDown,
  chevronRight: ChevronRight,
  chevronDown: ChevronDown,
  // Facts about a client, an item, or a sale.
  mail: Mail,
  phone: Phone,
  message: MessageSquareText,
  payout: Banknote,
  receipt: Receipt,
  code: Hash,
  tag: Tag,
  clock: Clock,
  calendar: Calendar,
  package: Package,
  shipped: PackageCheck,
  store: Store,
  link: Link,
  lock: Lock,
  bell: Bell,
  photo: Image,
  noPhoto: ImageOff,
  spreadsheet: FileSpreadsheet,
  document: FileText,
  // The honest status tones (StatusBadge) and a note.
  success: CircleCheck,
  inProgress: RefreshCw,
  checking: Search,
  failed: OctagonAlert,
  actionNeeded: TriangleAlert,
  neutral: CircleDashed,
  info: Info,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof icons;

/**
 * An icon by name. It is decoration beside words unless `label` says what it means by itself;
 * `size` is its side in pixels at the default text size, and it grows with the text.
 */
export function Icon({
  name,
  size = 20,
  label,
  className,
}: {
  readonly name: IconName;
  readonly size?: number;
  readonly label?: string;
  readonly className?: string;
}) {
  const Shape = icons[name];
  const side = `${String(size / 16)}rem`;
  return (
    <Shape
      className={className === undefined ? 'ds-icon' : `ds-icon ${className}`}
      width={side}
      height={side}
      strokeWidth={1.75}
      focusable="false"
      {...(label === undefined
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': label, 'aria-hidden': false })}
    />
  );
}
