import { describe, expect, it } from 'vitest';
import { makeSessionTitle, splitMessage } from '@paratel/core';

describe('splitMessage', () => {
  it('returns short text unchanged', () => {
    expect(splitMessage('hello', 10)).toEqual(['hello']);
  });

  it('splits long text into bounded chunks', () => {
    const chunks = splitMessage('a'.repeat(9000), 4000);
    expect(chunks).toHaveLength(3);
    expect(chunks.every((chunk) => chunk.length <= 4000)).toBe(true);
    expect(chunks.join('')).toBe('a'.repeat(9000));
  });

  it('prefers breaking on whitespace', () => {
    const chunks = splitMessage('word '.repeat(20), 12);
    expect(chunks.every((chunk) => chunk.length <= 12)).toBe(true);
    expect(chunks.join(' ').replace(/\s+/g, ' ').trim()).toBe('word '.repeat(20).trim());
  });
});

describe('makeSessionTitle', () => {
  it('collapses whitespace', () => {
    expect(makeSessionTitle('  Plan\n a   trip  ')).toBe('Plan a trip');
  });

  it('truncates long titles with an ellipsis', () => {
    const title = makeSessionTitle('a'.repeat(100), 10);
    expect(title).toHaveLength(10);
    expect(title.endsWith('…')).toBe(true);
  });

  it('falls back to a default for empty content', () => {
    expect(makeSessionTitle('   ')).toBe('New chat');
  });
});
