import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';

import { AppContext, useSessionState, type AppServices } from './app-context.tsx';
import type { FeatureSet } from './frame/features.ts';
import { appRoutes } from './frame/router.tsx';
import { SignInPage } from './frame/SignInPage.tsx';
import { LoadingState } from './frame/states.tsx';

/**
 * The signed-in app. Its router, and so every screen, exists only while someone is signed in:
 * it is made when this is drawn and disposed of when it goes, so after sign-out nothing listens
 * to Back and Forward and no screen's code runs. It is made in an effect, not during drawing,
 * so React's double run of effects in development leaves one live router, not a disposed one.
 */
function SignedIn({ features }: { readonly features: FeatureSet }) {
  const [router, setRouter] = useState<ReturnType<typeof createBrowserRouter>>();
  useEffect(() => {
    const created = createBrowserRouter(appRoutes(features));
    setRouter(created);
    return () => {
      created.dispose();
    };
  }, [features]);
  return router === undefined ? (
    <LoadingState label="Opening Listora" />
  ) : (
    <RouterProvider router={router} />
  );
}

function Gate({ features }: { readonly features: FeatureSet }) {
  const state = useSessionState();
  switch (state.status) {
    case 'restoring':
      return <LoadingState label="Opening Listora" />;
    case 'signed_out':
      // Whatever the address, a visitor who is not signed in gets the sign-in and nothing else.
      // The address stays, so signing in opens the page that was asked for.
      return <SignInPage />;
    case 'signed_in':
      return <SignedIn features={features} />;
  }
}

/** The web app: the sign-in, or the frame with the features found by folder. */
export function App({
  services,
  features,
}: {
  readonly services: AppServices;
  readonly features: FeatureSet;
}) {
  return (
    <AppContext value={services}>
      <QueryClientProvider client={services.queryClient}>
        <Gate features={features} />
      </QueryClientProvider>
    </AppContext>
  );
}
