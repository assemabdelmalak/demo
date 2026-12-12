import { type ReactNode } from 'react';

/**
 * Adds nothing to the page. Next places a segment's not-found and error pages around its layout's
 * children, so without a layout here the page's `notFound()` would show the root not-found page
 * instead of this segment's own words.
 */
export default function Segment({ children }: { children: ReactNode }) {
  return children;
}
