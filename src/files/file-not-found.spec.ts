import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { fileNotFound, type FileNotFoundReason } from './file-not-found.js';

function spyLogger() {
  return { warn: vi.fn(), debug: vi.fn(), log: vi.fn(), error: vi.fn(), verbose: vi.fn(), fatal: vi.fn() };
}

const base = { requestId: 'req-1', publicId: 'pub-1', variant: 'card' };

describe('fileNotFound (H1)', () => {
  it.each<[FileNotFoundReason, 'warn' | 'debug']>([
    ['file-missing', 'warn'],
    ['variant-row-missing', 'warn'],
    ['asset-missing', 'debug'],
    ['publication-denied', 'debug'],
  ])('%s logs at %s outside production', (reason, level) => {
    const logger = spyLogger();
    fileNotFound(logger, 'development', { ...base, reason, storageKey: 'assets/2026/09/x.webp' });
    expect(logger[level]).toHaveBeenCalledTimes(1);
    const other = level === 'warn' ? 'debug' : 'warn';
    expect(logger[other]).not.toHaveBeenCalled();
    expect(logger[level].mock.calls[0][0]).toMatchObject({ event: 'file-not-found', requestId: 'req-1', publicId: 'pub-1', variant: 'card', reason });
  });

  it.each<FileNotFoundReason>(['asset-missing', 'publication-denied'])('%s writes nothing in production', (reason) => {
    const logger = spyLogger();
    fileNotFound(logger, 'production', { ...base, reason });
    for (const fn of Object.values(logger)) expect(fn).not.toHaveBeenCalled();
  });

  it.each<FileNotFoundReason>(['file-missing', 'variant-row-missing'])('%s still warns in production', (reason) => {
    const logger = spyLogger();
    fileNotFound(logger, 'production', { ...base, reason });
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('carries storageKey only for file-missing', () => {
    const missing = spyLogger();
    fileNotFound(missing, 'production', { ...base, reason: 'file-missing', storageKey: 'assets/2026/09/x.webp' });
    expect(missing.warn.mock.calls[0][0]).toHaveProperty('storageKey', 'assets/2026/09/x.webp');

    const variant = spyLogger();
    fileNotFound(variant, 'production', { ...base, reason: 'variant-row-missing', storageKey: 'should-not-appear' });
    expect(variant.warn.mock.calls[0][0]).not.toHaveProperty('storageKey');
  });

  it('returns the exact exception the routes threw before H1', () => {
    const err = fileNotFound(spyLogger(), 'production', { ...base, reason: 'asset-missing' });
    const before = new NotFoundException();
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.getStatus()).toBe(before.getStatus());
    expect(err.getResponse()).toEqual(before.getResponse());
    expect(err.message).toBe(before.message);
  });
});
