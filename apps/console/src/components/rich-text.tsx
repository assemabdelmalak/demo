import { type ReactNode } from 'react';

/**
 * Tags the catalogues may use in rich messages (`t.rich`). `<ltr>` keeps an example such as a
 * phone number or a colour code left to right inside Arabic text, where the bidi algorithm would
 * otherwise reverse its groups (`+961 70 123 456` read as `456 123 70 961+`).
 */
export const richTags = {
  ltr: (chunks: ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
};
