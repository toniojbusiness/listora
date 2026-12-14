// The gallery's entry. It loads the design language exactly as the app does (its one entry,
// which brings its own CSS) and nothing of the app's frame, so the pictures show the design
// language standing by itself.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';

import { Gallery } from './Gallery.tsx';

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no #root element');
createRoot(container).render(
  <StrictMode>
    {/* Links go nowhere: the gallery is one page. */}
    <MemoryRouter>
      <Gallery />
    </MemoryRouter>
  </StrictMode>,
);
