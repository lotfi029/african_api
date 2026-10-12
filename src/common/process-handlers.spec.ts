import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger, type INestApplicationContext } from '@nestjs/common';
import { installProcessHandlers, registerAppForShutdown, resetProcessHandlersForTest } from './process-handlers.js';

// The handlers are captured from a process.on spy and called directly, not
// emitted on the real process: vitest has its own uncaughtException and
// unhandledRejection listeners and would report the test error as a failure.
type Handler = (arg: unknown) => void;

describe('installProcessHandlers (AFRICA-PERF-1.3)', () => {
  let handlers: Record<string, Handler>;
  let exit: ReturnType<typeof vi.fn<(code: number) => void>>;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    handlers = {};
    vi.spyOn(process, 'on').mockImplementation(((event: string, fn: Handler) => {
      handlers[event] = fn;
      return process;
    }) as typeof process.on);
    logged = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    exit = vi.fn<(code: number) => void>();
    resetProcessHandlersForTest();
    installProcessHandlers(exit);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const fakeApp = (close: () => Promise<void>) => ({ close }) as unknown as INestApplicationContext;

  it('logs a stray rejection and keeps the process running', () => {
    handlers.unhandledRejection(new Error('x'));
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('x'), 'UnhandledRejection');
    expect(exit).not.toHaveBeenCalled();
  });

  it('closes the app, then exits once with code 1 on an uncaught exception', async () => {
    const close = vi.fn(() => Promise.resolve());
    registerAppForShutdown(fakeApp(close));
    handlers.uncaughtException(new Error('y'));
    handlers.uncaughtException(new Error('again'));
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    expect(close).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(1);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('y'), 'UncaughtException');
  });

  it('exits after 5 s when closing the app hangs', () => {
    vi.useFakeTimers();
    registerAppForShutdown(fakeApp(() => new Promise<void>(() => undefined)));
    handlers.uncaughtException(new Error('z'));
    vi.advanceTimersByTime(4999);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
