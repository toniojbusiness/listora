// The design language's one entry: importing it loads the tokens and the page's own styles, and
// it hands out every component, icon, and helper a screen draws with (README.md has a line on
// each). A screen imports from here and nowhere deeper:
//
//   import { Button, Page, toast } from '../../design/index.ts';
import './tokens.css';
import './base.css';
import './type.css';
import './tone.css';

export { Looptag, Wordmark } from './brand/Brand.tsx';
export {
  CLIENT_COLORS,
  clientColorNamed,
  clientColorTitle,
  suggestedClientColor,
  type ClientColorName,
} from './client-color.ts';
export {
  AppFrame,
  SideNavList,
  SideNavRow,
  SideNavSection,
  type AppFrameProps,
  type SideNavRowProps,
} from './components/AppFrame.tsx';
export {
  Button,
  ButtonLink,
  IconButton,
  Spinner,
  buttonClassName,
  type ButtonLinkProps,
  type ButtonLook,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
  type IconButtonProps,
} from './components/Button.tsx';
export {
  CheckRow,
  DataTable,
  Fact,
  Facts,
  List,
  ListRow,
  Money,
  ProgressBar,
  Thumbnail,
  type CheckRowProps,
  type DataTableProps,
  type FactProps,
  type FactsProps,
  type ListRowProps,
  type MoneyProps,
  type ProgressBarProps,
  type TableColumn,
  type TableSort,
} from './components/data.tsx';
export {
  ConfirmDialog,
  Dialog,
  REMOVAL_WORD,
  RemovalDialog,
  isRemovalWord,
  type ConfirmDialogProps,
  type DialogProps,
  type RemovalDialogProps,
} from './components/Dialog.tsx';
export {
  Checkbox,
  ChoiceChips,
  ChoiceList,
  ClientColorPicker,
  MoneyField,
  SelectField,
  TextArea,
  TextField,
  type CheckboxProps,
  type ChoiceChipsProps,
  type ChoiceListProps,
  type ChoiceOption,
  type ChoiceRowOption,
  type ClientColorPickerProps,
  type FieldProps,
  type MoneyFieldProps,
  type SelectFieldProps,
  type TextAreaProps,
  type TextFieldProps,
} from './components/fields.tsx';
export {
  Card,
  LinkCard,
  Page,
  Row,
  Section,
  Stack,
  type CardProps,
  type Gap,
  type LinkCardProps,
  type PageProps,
  type RowProps,
  type SectionProps,
  type StackProps,
} from './components/layout.tsx';
export {
  Avatar,
  Chip,
  IconTile,
  StampMark,
  avatarInitials,
  type AvatarProps,
  type ChipProps,
  type IconTileProps,
  type StampMarkProps,
} from './components/marks.tsx';
export {
  PhotoCard,
  PhotoWall,
  type PhotoCardProps,
  type PhotoWallProps,
} from './components/PhotoWall.tsx';
export {
  Banner,
  EmptyState,
  ErrorState,
  LoadingState,
  Skeleton,
  type BannerProps,
  type EmptyStateProps,
  type ErrorStateProps,
  type LoadingStateProps,
  type SkeletonProps,
} from './components/states.tsx';
export {
  BrightTag,
  ClientMark,
  CodeChip,
  Stamp,
  StatusBadge,
  type BrightTagProps,
  type ClientMarkProps,
  type StatusBadgeProps,
  type StatusDisplay,
} from './components/status.tsx';
export { TagCard, type TagCardProps } from './components/TagCard.tsx';
export { dismissToasts, toast, type ToastOptions } from './components/toast.tsx';
export { Icon, icons, type IconName } from './icons.tsx';
export { formatMoney, formatMoneyInput, parseMoneyInput, type MoneyAmount } from './money.ts';
export { statusLook, type Tone } from './tone.ts';
