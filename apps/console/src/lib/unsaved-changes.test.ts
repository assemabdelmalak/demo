import { describe, expect, it } from 'vitest';

import { leaveTarget } from './unsaved-changes';

const HERE = 'https://app.example/r/1/settings';

function click(
  href: string | null,
  overrides: Partial<{
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    defaultPrevented: boolean;
    target: string;
    download: boolean;
  }> = {},
) {
  const anchor =
    href === null
      ? null
      : {
          href: new URL(href, HERE).href,
          target: overrides.target ?? '',
          hasAttribute: (name: string) => name === 'download' && overrides.download === true,
        };
  return {
    defaultPrevented: overrides.defaultPrevented ?? false,
    button: overrides.button ?? 0,
    metaKey: overrides.metaKey ?? false,
    ctrlKey: overrides.ctrlKey ?? false,
    shiftKey: overrides.shiftKey ?? false,
    altKey: overrides.altKey ?? false,
    target: { closest: () => anchor } as unknown as EventTarget,
  };
}

describe('leaveTarget', () => {
  it('holds a plain click on a link to another console page', () => {
    expect(leaveTarget(click('/r/1/menu'), HERE)).toBe('/r/1/menu');
    expect(leaveTarget(click('/r/2/settings?tab=x#top'), HERE)).toBe('/r/2/settings?tab=x#top');
  });

  it('lets through clicks that keep this page', () => {
    expect(leaveTarget(click(null), HERE)).toBeNull();
    expect(leaveTarget(click('#main'), HERE)).toBeNull();
    expect(leaveTarget(click('/r/1/menu', { metaKey: true }), HERE)).toBeNull();
    expect(leaveTarget(click('/r/1/menu', { ctrlKey: true }), HERE)).toBeNull();
    expect(leaveTarget(click('/r/1/menu', { button: 1 }), HERE)).toBeNull();
    expect(leaveTarget(click('/r/1/menu', { target: '_blank' }), HERE)).toBeNull();
    expect(leaveTarget(click('/r/1/menu', { defaultPrevented: true }), HERE)).toBeNull();
  });

  it("leaves other sites and downloads to the browser's own question", () => {
    expect(leaveTarget(click('https://other.example/'), HERE)).toBeNull();
    expect(leaveTarget(click('/r/1/qr.pdf', { download: true }), HERE)).toBeNull();
  });
});
