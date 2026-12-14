// The tones a component can take, and how the API's honest status vocabulary maps onto them
// (docs/features/design.md, "Honest status first"): only `success` looks done, work in progress
// is blue, a step only the seller can move on is amber, and a failure is red.
import type { IconName } from './icons.tsx';

export type Tone = 'brand' | 'success' | 'info' | 'warning' | 'danger' | 'neutral';

/** A status's tone as the server sends it: one of the contract's six, or one added later. */
export type StatusToneName = string;

const STATUS_TONES: Readonly<
  Record<string, { readonly tone: Tone; readonly icon: IconName } | undefined>
> = {
  success: { tone: 'success', icon: 'success' },
  in_progress: { tone: 'info', icon: 'inProgress' },
  checking: { tone: 'info', icon: 'checking' },
  failed: { tone: 'danger', icon: 'failed' },
  action_needed: { tone: 'warning', icon: 'actionNeeded' },
  neutral: { tone: 'neutral', icon: 'neutral' },
};

/**
 * How a status is drawn. A tone this build does not know (the contract's set is open) is drawn
 * as neutral, so nothing ever looks done that the server did not call done.
 */
export function statusLook(tone: StatusToneName): {
  readonly tone: Tone;
  readonly icon: IconName;
} {
  return (
    (Object.hasOwn(STATUS_TONES, tone) ? STATUS_TONES[tone] : undefined) ?? {
      tone: 'neutral',
      icon: 'neutral',
    }
  );
}
