import { describe, expect, it } from 'vitest';

import {
  cleanText,
  cutText,
  holdsAddress,
  holdsContact,
  languageOf,
  withoutContacts,
} from './clean-text.js';

describe('holdsContact (ADR-077)', () => {
  it.each([
    'Call us 03/123456',
    '03 123 456',
    'هاتف ٠٣/١٢٣٤٥٦',
    '01-234567',
    '70 123 456',
    '81/123456',
    '+961 3 123 456',
    '+961-70-123456',
    '0096170123456',
    'Delivery: 1 234 567',
    'واتساب 71123456',
    'info@example.com',
    'www.example.com',
    'example.com/menu',
    '@our_restaurant',
  ])('finds one in %s', (text) => {
    expect(holdsContact(text)).toBe(true);
  });

  it.each([
    'Kibbeh (6 pcs)',
    '450,000 LL',
    '1.250.000 ل.ل',
    '70.500.000 LL',
    'S 5 / L 8',
    'Chicken 03',
    'Coca-Cola 330 ml',
    'Since 1975',
    'Fish @ market price',
    'Grilled meat, tomatoes. Served hot.',
  ])('finds none in %s', (text) => {
    expect(holdsContact(text)).toBe(false);
  });
});

describe('text of a menu', () => {
  it('drops the sentence with a contact and keeps the rest', () => {
    expect(withoutContacts('Fresh every day. Order on 03/123456! Served with bread.')).toBe(
      'Fresh every day. Served with bread.',
    );
    expect(withoutContacts('Call 03. 123456 now')).toBe('');
    expect(withoutContacts('Fresh every day.')).toBe('Fresh every day.');
  });

  it('knows an address on a line of its own', () => {
    expect(holdsAddress('Hamra Street, facing the bank')).toBe(true);
    expect(holdsAddress('شارع الحمرا، بناية النور')).toBe(true);
    expect(holdsAddress('Ask for the dish of the day')).toBe(false);
  });

  it('removes hidden characters and folds spaces', () => {
    expect(cleanText('  Kibbeh\u0000 \u202e nayyeh\n\traw ')).toBe('Kibbeh nayyeh raw');
  });

  it('cuts at a length without breaking a character', () => {
    expect(cutText('Hummus', 10)).toEqual({ text: 'Hummus', cut: false });
    expect(cutText('Hummus beiruti', 7)).toEqual({ text: 'Hummus', cut: true });
    expect(cutText('ab😀', 3)).toEqual({ text: 'ab', cut: true });
  });

  it('goes by the script when the language does not fit it', () => {
    expect(languageOf('حمص', 'en')).toBe('ar');
    expect(languageOf('Hummus', 'ar')).toBe('en');
    expect(languageOf('Taboulé', 'fr')).toBe('fr');
    expect(languageOf('7up', 'en')).toBe('en');
    expect(languageOf('123', 'ar')).toBe('ar');
  });
});

describe('cleanText', () => {
  it('drops half a character, which PostgreSQL cannot store (security review of Phase 6)', () => {
    expect(cleanText('Hum\ud83dmus \udc4d')).toBe('Hummus');
    expect(cleanText('Hummus 🧆')).toBe('Hummus 🧆');
  });
});
