// What a screen feature hands the frame. Each feature is a folder, `src/features/<name>/`, with a
// `feature.ts` (or `feature.tsx`) that exports `feature: WebFeature`. The frame finds every one
// by folder at build time (features.ts), so no piece edits a shared route table or side list
// (docs/features/web.md, "How a feature plugs in").
import type { components } from '@listora/api-contract/types';
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';

export type Client = components['schemas']['Client'];

/** A row of the side list. */
export interface NavRow {
  /** The row's words, such as `Money`. */
  readonly label: string;
  /** Where it goes: a path of the app, such as `/money`. */
  readonly to: string;
  /** Lower comes first. `NAV_ORDER` (nav-order.ts) has each feature's place. */
  readonly order: number;
  /** An icon of the design system, drawn before the label and hidden from screen readers. */
  readonly icon?: ComponentType<{ className?: string }>;
}

/** A section a feature draws on a client's page (the clients feature assembles the page). */
export interface ClientSection {
  /** Unique among every feature's sections; also the section's anchor on the page. */
  readonly id: string;
  /** The section's heading, such as `Money`. */
  readonly title: string;
  /** Lower comes first. */
  readonly order: number;
  readonly Component: ComponentType<{ readonly client: Client }>;
}

export interface WebFeature {
  /** The folder's name. */
  readonly name: string;
  /**
   * Routes drawn inside the signed-in frame, beside the side list. Paths are relative to the
   * app's root (`money`, `money/statements/:id`); one feature may claim the home page with
   * `index: true`. Use `lazy` for a screen's code, so it loads when first opened.
   */
  readonly routes?: readonly RouteObject[];
  readonly nav?: readonly NavRow[];
  readonly clientSections?: readonly ClientSection[];
}
