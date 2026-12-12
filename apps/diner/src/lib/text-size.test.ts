import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_TEXT_SIZE,
  isTextSize,
  readTextSize,
  TEXT_SCALES,
  TEXT_SIZE_STORAGE_KEY,
  TEXT_SIZES,
  textSizeScript,
  writeTextSize,
} from './text-size';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

const refusing = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {
    throw new Error('SecurityError');
  },
};

/** Runs the page's script against a fake `<html>` and storage; returns the attribute it set. */
function runScript(storage: unknown): string | undefined {
  const attributes: Record<string, string> = {};
  runInNewContext(textSizeScript(), {
    localStorage: storage,
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => {
          attributes[name] = value;
        },
      },
    },
  });
  return attributes['data-text-size'];
}

describe('text size (ADR-058)', () => {
  it('has three sizes, growing, the first at the normal size', () => {
    expect(TEXT_SIZES).toEqual(['base', 'large', 'largest']);
    expect(DEFAULT_TEXT_SIZE).toBe('base');
    expect(TEXT_SCALES.base).toBe(1);
    expect(TEXT_SCALES.large).toBeGreaterThan(TEXT_SCALES.base);
    expect(TEXT_SCALES.largest).toBeGreaterThan(TEXT_SCALES.large);
  });

  it('knows its own sizes and nothing else', () => {
    for (const size of TEXT_SIZES) expect(isTextSize(size)).toBe(true);
    for (const other of ['', 'huge', 'LARGE', null, undefined, 2])
      expect(isTextSize(other)).toBe(false);
  });

  it('reads the kept choice, and the default for nothing, junk or refused storage', () => {
    expect(readTextSize(memoryStorage({ [TEXT_SIZE_STORAGE_KEY]: 'largest' }))).toBe('largest');
    expect(readTextSize(memoryStorage())).toBe('base');
    expect(readTextSize(memoryStorage({ [TEXT_SIZE_STORAGE_KEY]: '<script>' }))).toBe('base');
    expect(readTextSize(refusing)).toBe('base');
    expect(readTextSize(null)).toBe('base');
  });

  it('keeps a bigger size, forgets the default, and shrugs off refused storage', () => {
    const storage = memoryStorage();
    writeTextSize(storage, 'large');
    expect(storage.items.get(TEXT_SIZE_STORAGE_KEY)).toBe('large');
    writeTextSize(storage, 'base');
    expect(storage.items.has(TEXT_SIZE_STORAGE_KEY)).toBe(false);
    expect(() => {
      writeTextSize(refusing, 'largest');
    }).not.toThrow();
  });

  it("the page's script sets the kept size, and the default otherwise", () => {
    expect(runScript(memoryStorage({ [TEXT_SIZE_STORAGE_KEY]: 'large' }))).toBe('large');
    expect(runScript(memoryStorage({ [TEXT_SIZE_STORAGE_KEY]: 'largest' }))).toBe('largest');
    expect(runScript(memoryStorage({ [TEXT_SIZE_STORAGE_KEY]: 'base' }))).toBe('base');
    expect(runScript(memoryStorage({ [TEXT_SIZE_STORAGE_KEY]: 'huge' }))).toBe('base');
    expect(runScript(memoryStorage())).toBe('base');
    expect(runScript(refusing)).toBe('base');
  });

  it('the stylesheet scales the type by the same amounts', () => {
    const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
    for (const size of TEXT_SIZES.filter((s) => s !== 'base')) {
      expect(css).toContain(`[data-text-size='${size}']`);
      expect(css).toContain(`--text-scale: ${String(TEXT_SCALES[size])};`);
    }
  });
});
