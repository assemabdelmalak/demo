import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  AA_TEXT,
  contrastRatio,
  hoverShade,
  readableOn,
  relativeLuminance,
} from '../lib/contrast.js';
import { PARTICIPANT_PALETTE, PRESET_IDS, PRESETS } from './presets.js';
import { resolveTheme, themeCssVariables } from './restaurant-theme.js';

describe('contrast', () => {
  it('matches the WCAG reference values', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('picks the more readable of black and white', () => {
    expect(readableOn('#ffffff')).toBe('#000000');
    expect(readableOn('#1b1d24')).toBe('#ffffff');
    expect(readableOn('#ffc914')).toBe('#000000');
  });

  it('rejects anything that is not #rrggbb', () => {
    expect(() => relativeLuminance('red')).toThrow();
    expect(() => hoverShade('red', '#ffffff')).toThrow();
  });
});

describe('hoverShade', () => {
  it('moves the fill away from the text colour', () => {
    expect(hoverShade('#4e6b2f', '#ffffff')).toBe('#46602a');
    expect(hoverShade('#e5484d', '#000000')).toBe('#e85a5f');
    expect(hoverShade('#b42318', '#ffffff')).toBe('#a22016');
    expect(hoverShade('#000000', '#ffffff')).toBe('#000000');
    expect(hoverShade('#ffffff', '#000000')).toBe('#ffffff');
  });

  it('never lowers text contrast for any primary an owner can pick', () => {
    // Every colour on a 17-step grid per channel (4913 colours), with its auto-picked text colour.
    const steps = Array.from({ length: 17 }, (_, i) => Math.min(255, i * 16));
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const fill = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
          const text = readableOn(fill);
          expect(contrastRatio(text, hoverShade(fill, text))).toBeGreaterThanOrEqual(
            contrastRatio(text, fill),
          );
        }
  });

  it('matches the hover colours written in the stylesheets', () => {
    const css = (file: string) =>
      readFileSync(new URL(`../styles/${file}`, import.meta.url), 'utf8');
    const value = (source: string, name: string) =>
      new RegExp(`${name}:\\s*(#[0-9a-f]{6});`).exec(source)?.[1];
    const tokens = css('tokens.css');
    expect(value(tokens, '--primary-hover')).toBe(
      hoverShade(value(tokens, '--primary') ?? '', '#ffffff'),
    );
    expect(value(tokens, '--danger-hover')).toBe(
      hoverShade(value(tokens, '--danger') ?? '', '#ffffff'),
    );
    const dark = css('console.css').split("[data-theme='dark']")[1] ?? '';
    expect(value(dark, '--console-primary-hover')).toBe(
      hoverShade(value(dark, '--console-primary') ?? '', '#000000'),
    );
  });

  it('keeps every allergen status colour at AA, light and dark (UX_SPEC §3)', () => {
    const css = (file: string) =>
      readFileSync(new URL(`../styles/${file}`, import.meta.url), 'utf8');
    const value = (source: string, name: string) =>
      new RegExp(`${name}:\\s*(#[0-9a-f]{6});`).exec(source)?.[1] ?? '';
    const light = css('tokens.css');
    const dark = css('console.css').split("[data-theme='dark']")[1] ?? '';
    for (const status of ['contains', 'may-contain', 'free', 'unknown']) {
      const name = `--allergen-${status}`;
      expect(contrastRatio(value(light, name), '#ffffff'), name).toBeGreaterThanOrEqual(AA_TEXT);
      // The dark background, cards and the secondary surface.
      for (const surface of ['#1b1d24', '#22252d', '#2c2f38']) {
        expect(contrastRatio(value(dark, name), surface), name).toBeGreaterThanOrEqual(AA_TEXT);
      }
    }
  });
});

describe.each(PRESET_IDS)('preset %s', (id) => {
  const preset = PRESETS[id];

  it('keeps body and muted text at WCAG AA on its surface', () => {
    expect(contrastRatio(preset.ink, preset.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio(preset.muted, preset.surface)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('keeps button text at WCAG AA on the primary colour, resting and hovered', () => {
    expect(contrastRatio(preset.onPrimary, preset.primary)).toBeGreaterThanOrEqual(AA_TEXT);
    const hover = themeCssVariables(resolveTheme({ preset: id }))['--primary-hover'] ?? '';
    expect(contrastRatio(preset.onPrimary, hover)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('resolveTheme', () => {
  it('defaults to Zaatar', () => {
    expect(resolveTheme(undefined).preset).toBe('zaatar');
    expect(resolveTheme({ preset: 'unknown' }).preset).toBe('zaatar');
  });

  it("applies the owner's primary and derives a readable onPrimary", () => {
    const light = resolveTheme({ preset: 'corniche', primaryColor: '#FFC914' });
    expect(light.primary).toBe('#ffc914');
    expect(light.onPrimary).toBe('#000000');
    expect(light.primaryMeetsAa).toBe(false);
    expect(resolveTheme({ preset: 'plain', primaryColor: '#123456' }).onPrimary).toBe('#ffffff');
  });

  it('ignores malformed colours', () => {
    expect(resolveTheme({ primaryColor: 'url(javascript:alert(1))' }).primary).toBe(
      PRESETS.zaatar.primary,
    );
  });

  it('exposes the colours as CSS variables', () => {
    expect(themeCssVariables(resolveTheme({ preset: 'rooftop' }))).toMatchObject({
      '--surface': '#1b1d24',
      '--primary': '#e5484d',
      '--primary-hover': '#e85a5f',
    });
  });
});

describe('participant palette', () => {
  it('has twelve distinct colours', () => {
    expect(new Set(PARTICIPANT_PALETTE).size).toBe(12);
  });
});
