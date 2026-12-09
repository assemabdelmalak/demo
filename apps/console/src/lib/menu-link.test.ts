import { describe, expect, it } from 'vitest';

import { menuLink, menuLinkBase } from './menu-link';

describe('menuLinkBase', () => {
  it('drops the scheme and keeps the host and port', () => {
    expect(menuLinkBase('https://m.raddmenu.com')).toBe('m.raddmenu.com/r/');
    expect(menuLinkBase('http://localhost:3000')).toBe('localhost:3000/r/');
  });

  it('keeps a path prefix without doubling slashes', () => {
    expect(menuLinkBase('https://example.com/menu/')).toBe('example.com/menu/r/');
  });
});

describe('menuLink', () => {
  it('ends with the slug, or an ellipsis while there is none', () => {
    expect(menuLink('m.raddmenu.com/r/', 'beit-tayta')).toBe('m.raddmenu.com/r/beit-tayta');
    expect(menuLink('m.raddmenu.com/r/', '  ')).toBe('m.raddmenu.com/r/…');
  });
});
