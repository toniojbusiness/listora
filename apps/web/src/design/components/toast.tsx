// A passing confirmation: "Copied", "Marked as paid". `toast()` is a plain function, so a screen
// calls it from wherever its action ends, with nothing to wrap the app in: the first call puts
// one announced region at the end of the page, and every toast is drawn there.
import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';

import { Icon } from '../icons.tsx';
import './toast.css';

export interface ToastOptions {
  /**
   * `success` only for what is confirmed. `danger` is announced at once and stays until it is
   * closed; the others leave by themselves.
   */
  readonly tone?: 'neutral' | 'success' | 'danger';
  /** One thing to do about it: `{ label: 'Undo', onAction }`. Pressing it closes the toast. */
  readonly action?: { readonly label: string; readonly onAction: () => void };
}

interface ToastItem extends ToastOptions {
  readonly id: number;
  readonly message: string;
}

/** How long a toast stays: longer when it offers something to press. */
const STAY_MS = 5000;
const STAY_WITH_ACTION_MS = 9000;
/** A region is announced only for what is added after it exists, so the first toast waits for it. */
const REGION_SETTLE_MS = 100;

let items: readonly ToastItem[] = [];
let nextId = 1;
let mounted = false;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function publish(next: readonly ToastItem[]): void {
  items = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function dismiss(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (items.some((item) => item.id === id)) publish(items.filter((item) => item.id !== id));
}

function show(item: ToastItem): void {
  publish([...items, item]);
  if (item.tone === 'danger') return;
  timers.set(
    item.id,
    setTimeout(
      () => {
        dismiss(item.id);
      },
      item.action === undefined ? STAY_MS : STAY_WITH_ACTION_MS,
    ),
  );
}

function ToastRegion() {
  const shown = useSyncExternalStore(subscribe, () => items);
  return (
    <div className="ds-toasts" role="region" aria-label="Notifications" aria-live="polite">
      {shown.map((item) => (
        <div
          key={item.id}
          className="ds-toast"
          data-toast-tone={item.tone ?? 'neutral'}
          role={item.tone === 'danger' ? 'alert' : undefined}
        >
          {item.tone === 'success' ? <Icon name="success" size={18} /> : null}
          {item.tone === 'danger' ? <Icon name="failed" size={18} /> : null}
          <span className="ds-toast-message">{item.message}</span>
          {item.action === undefined ? null : (
            <button
              type="button"
              className="ds-toast-action"
              onClick={() => {
                item.action?.onAction();
                dismiss(item.id);
              }}
            >
              {item.action.label}
            </button>
          )}
          <button
            type="button"
            className="ds-toast-close"
            aria-label="Dismiss"
            onClick={() => {
              dismiss(item.id);
            }}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Puts the region on the page, once. Returns whether it was there already. */
function ensureRegion(): boolean {
  if (mounted) return true;
  mounted = true;
  const host = document.createElement('div');
  document.body.append(host);
  createRoot(host).render(<ToastRegion />);
  return false;
}

/**
 * Shows a passing message at the foot of the page and reads it to a screen reader. Returns a
 * function that takes it away early. A toast is one line of plain words; anything that must be
 * read or acted on belongs in a `Banner` on the page instead.
 */
export function toast(message: string, options: ToastOptions = {}): () => void {
  const item: ToastItem = { ...options, id: nextId, message };
  nextId += 1;
  if (ensureRegion()) {
    show(item);
  } else {
    timers.set(
      item.id,
      setTimeout(() => {
        timers.delete(item.id);
        show(item);
      }, REGION_SETTLE_MS),
    );
  }
  return () => {
    dismiss(item.id);
  };
}

/** Takes every toast away at once: when the seller signs out, and between tests. */
export function dismissToasts(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  publish([]);
}
