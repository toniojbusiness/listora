import { createContext, use } from 'react';
import type { RouteObject } from 'react-router';

import type {
  ClientSection,
  EveryoneSection,
  FramePart,
  NavRow,
  SaleSection,
  WebFeature,
} from './feature.ts';

/** Every feature's contribution, checked and put in order. */
export interface FeatureSet {
  readonly features: readonly WebFeature[];
  /** Every feature's routes, in the features' order by name. */
  readonly routes: readonly RouteObject[];
  /** The side list's rows, top to bottom. */
  readonly nav: readonly NavRow[];
  /** A client's page's sections, top to bottom. */
  readonly clientSections: readonly ClientSection[];
  /** A sale's page's sections, top to bottom. */
  readonly saleSections: readonly SaleSection[];
  /** The Everyone page's sections, top to bottom. */
  readonly everyoneSections: readonly EveryoneSection[];
  readonly frameParts: readonly FramePart[];
}

/** A feature folder is wrong in a way that would break another feature or the frame. */
export class FeatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeatureError';
  }
}

type FeatureModule = Partial<Record<'feature', WebFeature>>;

function folderOf(path: string): string {
  const match = /\/features\/([^/]+)\/feature\.tsx?$/.exec(path);
  if (match?.[1] === undefined) throw new FeatureError(`${path} is not a feature file`);
  return match[1];
}

function byOrder<Entry extends { readonly order: number }>(
  entries: readonly Entry[],
): readonly Entry[] {
  // A stable sort: two rows with one order keep their features' order by name.
  return entries.toSorted((a, b) => a.order - b.order);
}

/**
 * Checks the feature files found and puts their parts together. Two features may not claim the
 * same route, side-list address, or section id, and only one may be the home page: the build's
 * tests and the app's start fail with the names of both, instead of one quietly hiding the other.
 */
export function collectFeatures(modules: Readonly<Record<string, FeatureModule>>): FeatureSet {
  const features: WebFeature[] = [];
  const claimed = new Map<string, string>();
  const claim = (kind: string, key: string, feature: string): void => {
    const id = `${kind} ${key}`;
    const other = claimed.get(id);
    if (other !== undefined) {
      throw new FeatureError(`the ${feature} and ${other} features both have the ${id}`);
    }
    claimed.set(id, feature);
  };

  for (const path of Object.keys(modules).toSorted()) {
    const folder = folderOf(path);
    const feature = modules[path]?.feature;
    if (feature === undefined) throw new FeatureError(`${path} does not export \`feature\``);
    if (feature.name !== folder) {
      throw new FeatureError(`${path} names itself ${feature.name}; its folder is ${folder}`);
    }
    claim('feature', feature.name, feature.name);
    for (const route of feature.routes ?? []) {
      if (route.index === true) {
        claim('home', 'page', feature.name);
      } else if (route.path === undefined || route.path === '' || route.path.startsWith('/')) {
        throw new FeatureError(
          `a route of the ${feature.name} feature needs a path relative to the app, such as \`money\``,
        );
      } else {
        claim('route', route.path, feature.name);
      }
    }
    for (const row of feature.nav ?? []) claim('side list row', row.to, feature.name);
    for (const section of feature.clientSections ?? []) {
      claim('client section', section.id, feature.name);
    }
    for (const section of feature.saleSections ?? []) {
      claim('sale section', section.id, feature.name);
    }
    for (const section of feature.everyoneSections ?? []) {
      claim('Everyone section', section.id, feature.name);
    }
    for (const part of feature.frameParts ?? []) claim('frame part', part.id, feature.name);
    features.push(feature);
  }

  return {
    features,
    routes: features.flatMap((feature) => feature.routes ?? []),
    nav: byOrder(features.flatMap((feature) => feature.nav ?? [])),
    clientSections: byOrder(features.flatMap((feature) => feature.clientSections ?? [])),
    saleSections: byOrder(features.flatMap((feature) => feature.saleSections ?? [])),
    everyoneSections: byOrder(features.flatMap((feature) => feature.everyoneSections ?? [])),
    frameParts: features.flatMap((feature) => feature.frameParts ?? []),
  };
}

/** The features of this build: every `src/features/<name>/feature.ts(x)`, found by folder. */
export function discoverFeatures(): FeatureSet {
  return collectFeatures(
    import.meta.glob<FeatureModule>('../features/*/feature.{ts,tsx}', { eager: true }),
  );
}

/** The features of the app that is running, for the screens inside the signed-in frame. */
export const FeaturesContext = createContext<FeatureSet | undefined>(undefined);

/**
 * Every feature's contribution, for a screen that assembles a page from what other features
 * hand over: a client's page from `clientSections`, a sale's from `saleSections`, the Everyone
 * page from `everyoneSections`. A screen reads them here and never finds the features itself.
 */
export function useFeatures(): FeatureSet {
  const features = use(FeaturesContext);
  if (features === undefined) {
    throw new Error('useFeatures is for a screen inside the signed-in frame');
  }
  return features;
}
