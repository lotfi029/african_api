import { Logger, type INestApplicationContext } from '@nestjs/common';

let app: INestApplicationContext | undefined;
let exiting = false;

/** Called from bootstrap() once the app exists, so a crash can close it cleanly. */
export function registerAppForShutdown(instance: INestApplicationContext): void {
  app = instance;
}

const text = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e));

/**
 * AFRICA-PERF-1.3. A stray rejection (a timer in the mail sweep, the
 * maintenance job) is logged and the process keeps serving; without this
 * handler Node exits on it and visitors get a 503 with no log line. An
 * uncaught exception leaves state unknown: log it, close the app (DB pool,
 * timers) for at most 5 s, then exit so the supervisor (Docker's restart
 * policy on the VPS, lsnode on shared hosting) starts a clean process.
 */
export function installProcessHandlers(exit: (code: number) => void = (c) => process.exit(c)): void {
  process.on('unhandledRejection', (reason) => {
    Logger.error(text(reason), 'UnhandledRejection');
  });
  process.on('uncaughtException', (err) => {
    Logger.error(text(err), 'UncaughtException');
    if (exiting) return;
    exiting = true;
    const force = setTimeout(() => exit(1), 5000);
    force.unref();
    void (app?.close() ?? Promise.resolve())
      .catch(() => undefined)
      // let stdout drain before exiting; process.exit can cut off piped logs
      .finally(() => setImmediate(() => exit(1)));
  });
}

/** Tests only: forget the registered app and the exiting flag. */
export function resetProcessHandlersForTest(): void {
  app = undefined;
  exiting = false;
}
