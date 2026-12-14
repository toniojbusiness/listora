import type { ReactNode } from 'react';

/** How many letters a round mark is drawn for: more than two are drawn smaller. */
export function monogramSize(letters: string | undefined): 3 | 4 | undefined {
  if (letters === undefined || letters.length <= 2) return undefined;
  return letters.length === 3 ? 3 : 4;
}

/**
 * A round mark's letters. Up to three stand on one line; four stand two over two, so that even
 * the widest letters fit a circle without one being clipped or shrunk past reading. A client's
 * code letters are two to four.
 */
export function monogram(letters: string | undefined): ReactNode {
  if (letters === undefined || letters.length <= 3) return letters;
  return (
    <>
      <span className="ds-monogram-pair">{letters.slice(0, 2)}</span>
      <span className="ds-monogram-pair">{letters.slice(2, 4)}</span>
    </>
  );
}
