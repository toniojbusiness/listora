import { Link, useRouteError, type RouteObject } from 'react-router';

import { FeaturesContext, type FeatureSet } from './features.ts';
import { Shell, Welcome } from './Shell.tsx';
import { EmptyState, ErrorState } from './states.tsx';

/** An address no screen has. */
function NotFound() {
  return (
    <EmptyState
      heading="h1"
      title="This page does not exist"
      detail="The address may be mistyped, or the page may have moved."
      action={
        <Link to="/" className="button">
          Go to the first page
        </Link>
      }
    />
  );
}

/** A screen that failed to load or to draw: its words, and a way to start it again. */
function RouteProblem() {
  const error = useRouteError();
  return (
    <ErrorState
      problem={error}
      onRetry={() => {
        window.location.reload();
      }}
    />
  );
}

/**
 * The signed-in app's routes: the frame around every feature's routes. These exist only while
 * someone is signed in (App.tsx), so no screen's code runs, and nothing is asked of the API,
 * for a visitor who is not.
 */
export function appRoutes(features: FeatureSet): RouteObject[] {
  const hasHome = features.routes.some((route) => route.index === true);
  return [
    {
      path: '/',
      // Every screen inside the frame can read the features (`useFeatures`).
      element: (
        <FeaturesContext value={features}>
          <Shell nav={features.nav} parts={features.frameParts} />
        </FeaturesContext>
      ),
      errorElement: <RouteProblem />,
      children: [
        {
          // A screen's own failure is drawn inside the frame, with the side list still there.
          errorElement: <RouteProblem />,
          children: [
            ...(hasHome ? [] : [{ index: true, element: <Welcome /> }]),
            ...features.routes,
            { path: '*', element: <NotFound /> },
          ],
        },
      ],
    },
  ];
}
