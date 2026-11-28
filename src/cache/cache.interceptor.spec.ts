import { describe, expect, it, vi } from 'vitest';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { Subject, firstValueFrom, lastValueFrom, throwError, type Observable } from 'rxjs';
import { CacheInterceptor } from './cache.interceptor.js';
import { CacheService } from './cache.service.js';
import { ASSET_PUBLISH_TAG } from './asset-publish-tags.js';
import type { Env } from '../config/env.js';

const env = { CACHE_TTL_SECONDS: 60, CACHE_MAX_ENTRIES: 100 } as Env;

function request(path = '/api/v1/home', initial: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...initial };
  const res = {
    setHeader: (k: string, v: string) => (headers[k] = v),
    // Express's res.vary(): appends to an existing Vary instead of replacing it.
    vary: (field: string) => (headers['Vary'] = headers['Vary'] ? `${headers['Vary']}, ${field}` : field),
  };
  const req = { method: 'GET', path, query: {} };
  const ctx = { getHandler: () => null, switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) } as unknown as ExecutionContext;
  return { ctx, headers };
}

function setup(tags?: string[]) {
  const cache = new CacheService(env);
  const reflector = { get: () => tags } as unknown as Reflector;
  return { cache, interceptor: new CacheInterceptor(cache, reflector, env) };
}

describe('CacheInterceptor and a purge during a read (Nov 2026 review)', () => {
  it('does not cache a result read before the purge, and later requests do not join that run', async () => {
    const { interceptor, cache } = setup(['home']);
    const stale = new Subject<unknown>();
    const fresh = new Subject<unknown>();
    const handle = vi.fn().mockReturnValueOnce(stale).mockReturnValueOnce(fresh);

    const before = firstValueFrom(interceptor.intercept(request().ctx, { handle } as CallHandler));
    cache.purgeTag('home'); // an admin save lands while the first read is in flight
    const after = firstValueFrom(interceptor.intercept(request().ctx, { handle } as CallHandler));

    stale.next('old');
    stale.complete();
    await expect(before).resolves.toBe('old');
    expect(cache.get('GET:/api/v1/home:')).toBeUndefined();

    fresh.next('new');
    fresh.complete();
    await expect(after).resolves.toBe('new');
    expect(handle).toHaveBeenCalledTimes(2);
    expect(cache.get('GET:/api/v1/home:')).toBe('new');
  });

  it('still caches when an unrelated tag is purged mid-read', async () => {
    const { interceptor, cache } = setup(['home']);
    const source = new Subject<unknown>();
    const p = firstValueFrom(interceptor.intercept(request().ctx, { handle: () => source } as CallHandler));
    cache.purgeTag('languages');
    source.next('ok');
    source.complete();
    await expect(p).resolves.toBe('ok');
    expect(cache.get('GET:/api/v1/home:')).toBe('ok');
  });
});

describe('CacheInterceptor response headers (Nov 2026 review)', () => {
  it('keeps the CORS Vary: Origin and caps stale-while-revalidate at the TTL', async () => {
    const { interceptor } = setup();
    const r = request('/api/v1/library/all', { Vary: 'Origin' });
    const source = new Subject<unknown>();
    const p = firstValueFrom(interceptor.intercept(r.ctx, { handle: () => source } as CallHandler));
    source.next({ ok: 1 });
    source.complete();
    await p;
    expect(r.headers['Vary']).toBe('Origin, Accept-Language');
    expect(r.headers['Cache-Control']).toBe('public, max-age=60, stale-while-revalidate=60');
  });
});

describe('CacheInterceptor single-flight (AFRICA-PERF-2.3)', () => {
  it('runs the handler once for concurrent requests on one key; each response gets its own headers', async () => {
    const { interceptor, cache } = setup();
    const source = new Subject<unknown>();
    const handle = vi.fn((): Observable<unknown> => source);
    const a = request();
    const b = request();
    const pa = firstValueFrom(interceptor.intercept(a.ctx, { handle } as CallHandler));
    const pb = firstValueFrom(interceptor.intercept(b.ctx, { handle } as CallHandler));
    source.next({ ok: 1 });
    source.complete();
    await expect(pa).resolves.toEqual({ ok: 1 });
    await expect(pb).resolves.toEqual({ ok: 1 });
    expect(handle).toHaveBeenCalledOnce();
    expect(a.headers['Cache-Control']).toContain('public');
    expect(b.headers['Cache-Control']).toContain('public');
    expect(cache.get('GET:/api/v1/home:')).toEqual({ ok: 1 });
  });

  it('shares an error with the waiters, caches nothing, and lets the next request retry', async () => {
    const { interceptor, cache } = setup();
    const failing = vi.fn(() => throwError(() => new Error('db down')));
    const r1 = lastValueFrom(interceptor.intercept(request().ctx, { handle: failing } as CallHandler));
    await expect(r1).rejects.toThrow('db down');
    expect(cache.get('GET:/api/v1/home:')).toBeUndefined();

    const ok = vi.fn((): Observable<unknown> => new Subject<unknown>());
    const subject = new Subject<unknown>();
    ok.mockReturnValue(subject);
    const r2 = firstValueFrom(interceptor.intercept(request().ctx, { handle: ok } as CallHandler));
    subject.next('fresh');
    subject.complete();
    await expect(r2).resolves.toBe('fresh');
    expect(ok).toHaveBeenCalledOnce();
  });
});

describe('asset publish memo tag (AFRICA-PERF-2.3)', () => {
  it('is dropped by an owner-tag purge unless the write says it cannot change visibility', () => {
    const cache = new CacheService(env);
    cache.setMemo('asset-public:1', true, [ASSET_PUBLISH_TAG]);
    cache.purgeTag('home', { keepAssetPublish: true });
    expect(cache.getMemo('asset-public:1')).toBe(true);
    cache.purgeTag('languages');
    expect(cache.getMemo('asset-public:1')).toBe(true);
    cache.purgeTag('home');
    expect(cache.getMemo('asset-public:1')).toBeUndefined();
  });
});
