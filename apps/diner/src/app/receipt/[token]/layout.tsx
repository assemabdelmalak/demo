import { type ReactNode } from 'react';

/**
 * Nothing of its own: with a layout here, a receipt that opens nothing shows this segment's words
 * (`not-found.tsx`) rather than the root not-found page, which speaks of a menu.
 */
export default function Segment({ children }: { children: ReactNode }) {
  return children;
}
