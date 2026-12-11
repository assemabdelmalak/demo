// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRESETS } from '../theme/presets.js';
import { ThemeProvider } from '../theme/theme-provider.js';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from './alert-dialog.js';
import { Checkbox } from './checkbox.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog.js';
import { DirectionProvider } from './direction-provider.js';
import { Popover, PopoverContent, PopoverTrigger } from './popover.js';
import { SegmentedControl, SegmentedControlItem } from './segmented-control.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select.js';
import { Switch } from './switch.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table.js';
import { Textarea } from './textarea.js';
import { Toaster, useToast } from './toaster.js';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  document.body.innerHTML = '';
});

function render(node: React.ReactNode) {
  act(() => {
    root.render(node);
  });
}

function click(element: Element | null) {
  if (!element) throw new Error('nothing to click');
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function press(element: Element | null, key: string) {
  if (!element) throw new Error('no element for the key');
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);

describe('Dialog', () => {
  function OpenDialog({ closeLabel }: { closeLabel?: string }) {
    return (
      <Dialog defaultOpen>
        <DialogContent {...(closeLabel ? { closeLabel } : {})}>
          <DialogTitle>Regenerate the code</DialogTitle>
          <DialogDescription>Old printed codes will stop working.</DialogDescription>
        </DialogContent>
      </Dialog>
    );
  }

  it('is a labelled, described dialog with a named close button', () => {
    render(<OpenDialog closeLabel="Close" />);
    const dialog = $('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(
      document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')?.textContent,
    ).toBe('Regenerate the code');
    const close = $('[data-slot="dialog-close"]');
    expect(close?.textContent).toBe('Close');
    click(close);
    expect($('[role="dialog"]')).toBeNull();
  });

  it('shows no corner button without a label, and Escape still closes it', () => {
    render(<OpenDialog />);
    expect($('[data-slot="dialog-close"]')).toBeNull();
    press($('[role="dialog"]'), 'Escape');
    expect($('[role="dialog"]')).toBeNull();
  });

  it('stays centred with logical insets, so RTL needs nothing extra', () => {
    render(<OpenDialog />);
    const panel = $('[data-slot="dialog-content"]');
    expect(panel?.className).toContain('inset-x-4');
    expect(panel?.className).toContain('mx-auto');
    expect(panel?.className).not.toMatch(/\b-?translate-x/);
  });

  it('carries the restaurant theme into its portal', () => {
    render(
      <ThemeProvider theme={{ preset: 'rooftop' }}>
        <OpenDialog />
      </ThemeProvider>,
    );
    expect($('[data-slot="dialog-content"]')?.style.getPropertyValue('--surface')).toBe(
      PRESETS.rooftop.surface,
    );
  });
});

describe('AlertDialog', () => {
  it('asks for an answer and starts on Cancel, so Enter cannot confirm by accident', () => {
    const confirmed = vi.fn();
    render(
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>Regenerate?</AlertDialogTitle>
          <AlertDialogDescription>Old printed codes will stop working.</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction tone="danger" onClick={confirmed}>
              Regenerate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );
    expect($('[role="alertdialog"]')).not.toBeNull();
    expect(document.activeElement?.textContent).toBe('Cancel');
    const action = $('[data-slot="alert-dialog-action"]');
    expect(action?.className).toContain('bg-danger');
    click(action);
    expect(confirmed).toHaveBeenCalledOnce();
    expect($('[role="alertdialog"]')).toBeNull();
  });
});

describe('Select', () => {
  it('shows the chosen item on a trigger that takes the field wiring', () => {
    render(
      <Select defaultValue="lbp">
        <SelectTrigger id="currency" aria-describedby="currency-hint" aria-invalid>
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="usd">US dollar</SelectItem>
          <SelectItem value="lbp">Lebanese pound</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = $('#currency');
    expect(trigger?.getAttribute('role')).toBe('combobox');
    expect(trigger?.getAttribute('aria-describedby')).toBe('currency-hint');
    expect(trigger?.getAttribute('aria-invalid')).toBe('true');
    expect(trigger?.textContent).toContain('Lebanese pound');
    // Same look as an Input, so a form's fields line up.
    expect(trigger?.className).toContain('min-h-11');
    expect(trigger?.className).toContain('rounded-input');
  });
});

describe('Switch', () => {
  it('toggles aria-checked and slides towards the end side in either direction', () => {
    const changed = vi.fn();
    render(<Switch aria-label="Available today" onCheckedChange={changed} />);
    const toggle = $('[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    click(toggle);
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(changed).toHaveBeenCalledWith(true);
    const thumb = $('[data-slot="switch-thumb"]');
    expect(thumb?.className).toContain('data-[state=checked]:translate-x-5');
    expect(thumb?.className).toContain('rtl:data-[state=checked]:-translate-x-5');
  });

  it('keeps a 44 px tap area around the 24 px track', () => {
    render(<Switch aria-label="Visible" />);
    expect($('[role="switch"]')?.className).toContain('before:-inset-y-2.5');
  });
});

describe('Checkbox', () => {
  it('toggles, and shows a dash when indeterminate', () => {
    render(<Checkbox aria-label="Select Hummus" />);
    const box = $('[role="checkbox"]');
    expect(box?.getAttribute('aria-checked')).toBe('false');
    click(box);
    expect(box?.getAttribute('aria-checked')).toBe('true');

    render(<Checkbox aria-label="Select all" checked="indeterminate" />);
    expect($('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('mixed');
  });
});

describe('SegmentedControl', () => {
  function Statuses({ dir }: { dir: 'ltr' | 'rtl' }) {
    const [value, setValue] = useState('unknown');
    return (
      <DirectionProvider dir={dir}>
        <div dir={dir}>
          <SegmentedControl aria-label="Gluten" value={value} onValueChange={setValue}>
            <SegmentedControlItem value="contains">Contains</SegmentedControlItem>
            <SegmentedControlItem value="may_contain">May contain</SegmentedControlItem>
            <SegmentedControlItem value="free">Free</SegmentedControlItem>
            <SegmentedControlItem value="unknown">Not confirmed</SegmentedControlItem>
          </SegmentedControl>
          <output>{value}</output>
        </div>
      </DirectionProvider>
    );
  }

  const radios = () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
  const checked = () => radios().find((radio) => radio.getAttribute('aria-checked') === 'true');

  it('is a radio group with exactly one choice and one Tab stop', () => {
    render(<Statuses dir="ltr" />);
    expect($('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Gluten');
    expect(radios()).toHaveLength(4);
    expect(checked()?.textContent).toBe('Not confirmed');
    const group = $('[role="radiogroup"]');
    expect([group, ...radios()].filter((element) => element?.tabIndex === 0)).toHaveLength(1);
    click(radios()[0] ?? null);
    expect(checked()?.textContent).toBe('Contains');
    expect($('output')?.textContent).toBe('contains');
  });

  it('moves the choice with the arrow keys, mirrored in RTL', async () => {
    render(<Statuses dir="rtl" />);
    const first = radios()[0];
    click(first ?? null);
    act(() => {
      first?.focus();
    });
    // In RTL the next item is to the left. Radix moves focus on the next tick.
    press(first ?? null, 'ArrowLeft');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement?.textContent).toBe('May contain');
    expect($('output')?.textContent).toBe('may_contain');
  });
});

describe('Popover', () => {
  it('opens from its trigger and closes on Escape', () => {
    render(
      <Popover>
        <PopoverTrigger>Colour</PopoverTrigger>
        <PopoverContent>Pick a colour</PopoverContent>
      </Popover>,
    );
    const trigger = $('button');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    click(trigger);
    expect($('[data-slot="popover-content"]')?.textContent).toBe('Pick a colour');
    press($('[data-slot="popover-content"]'), 'Escape');
    expect($('[data-slot="popover-content"]')).toBeNull();
  });
});

describe('Tooltip', () => {
  it('opens on keyboard focus, describes its trigger and closes on Escape', () => {
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger>Help</TooltipTrigger>
          <TooltipContent>Shown to diners at the next publish</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    const trigger = $('button');
    act(() => {
      trigger?.focus();
    });
    const tooltip = $('[role="tooltip"]');
    expect(tooltip?.textContent).toBe('Shown to diners at the next publish');
    expect(trigger?.getAttribute('aria-describedby')).toBe(tooltip?.id);
    press(trigger, 'Escape');
    expect($('[role="tooltip"]')).toBeNull();
  });
});

describe('Table', () => {
  it('uses real table semantics with column headers', () => {
    const html = renderToStaticMarkup(
      <Table aria-label="Rate history">
        <TableHeader>
          <TableRow>
            <TableHead>Rate</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>89,500</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(html).toContain('<th data-slot="table-head" scope="col"');
    expect(html).toMatch(/role="region" aria-label="Rate history" tabindex="0"/);
  });

  it('adds no unnamed region or Tab stop without a label', () => {
    const html = renderToStaticMarkup(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>x</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(html).not.toContain('role="region"');
    expect(html).not.toContain('tabindex');
  });
});

describe('Textarea', () => {
  it('looks like an Input and keeps 16 px text', () => {
    const html = renderToStaticMarkup(<Textarea aria-label="Description" />);
    expect(html).toContain('rows="4"');
    expect(html).toContain('text-body');
    expect(html).toContain('rounded-input');
  });
});

describe('Toaster', () => {
  function SaveButton() {
    const { toast } = useToast();
    return (
      <button
        type="button"
        onClick={() => {
          toast({ title: 'Saved', tone: 'success' });
        }}
      >
        Save
      </button>
    );
  }

  it('shows a toast from anywhere inside it, with a named close button', () => {
    render(
      <Toaster label="Notifications" closeLabel="Dismiss">
        <SaveButton />
      </Toaster>,
    );
    click($('button'));
    const toast = $('[data-slot="toast"]');
    expect(toast?.textContent).toContain('Saved');
    expect(toast?.className).toContain('border-success');
    const close = [...(toast?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Dismiss',
    );
    click(close ?? null);
    expect($('[data-slot="toast"]')).toBeNull();
  });

  it('keeps at most three on screen', () => {
    render(
      <Toaster label="Notifications" closeLabel="Dismiss">
        <SaveButton />
      </Toaster>,
    );
    for (let i = 0; i < 5; i += 1) click($('button'));
    expect(document.querySelectorAll('[data-slot="toast"]')).toHaveLength(3);
  });

  it('fails loudly when used outside a Toaster', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => {
      render(<SaveButton />);
    }).toThrow('useToast must be used inside <Toaster>');
  });
});
