import { NestFactory } from '@nestjs/core';
import { Logger, RequestMethod } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { SwaggerModule } from '@nestjs/swagger';
import { ZodValidationPipe, cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module.js';
import { loadEnv, corsOrigins } from './config/env.js';
import { buildSwaggerConfig, fixNullableStringSchemas } from './swagger.config.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { requestIdMiddleware } from './common/request-id.middleware.js';
import { ipHashMiddleware } from './common/ip-hash.middleware.js';
import { RedactingJsonLogger } from './common/logging/redacting-json-logger.js';
import { resolveStorageRoot, storageRootProblem } from './config/storage-root.js';
import { installProcessHandlers, registerAppForShutdown } from './common/process-handlers.js';

// Before bootstrap(), so a rejection during startup is logged too.
installProcessHandlers();

async function bootstrap() {
  const env = loadEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // B2/NFR-11: structured JSON logs with a redaction pass, in production
    // only — a log aggregator wants JSON lines; a developer at a terminal
    // wants the default's colored, human-readable format. See
    // redacting-json-logger.ts for exactly what's redacted and why.
    logger: env.NODE_ENV === 'production' ? new RedactingJsonLogger() : undefined,
  });
  registerAppForShutdown(app);

  // Deployed behind Nginx (11-architecture.md §7); without this, req.ip is
  // the proxy's address and every ip_hash column records the same value for
  // every visitor.
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(ipHashMiddleware(env.IP_HASH_SALT));

  // Strict CSP (11-architecture.md §8): frame-src names exactly the three
  // providers D-12 allows to be embedded; img-src stays 'self' because
  // provider artwork is always copied locally, never hot-linked.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          frameSrc: [
            'https://www.youtube-nocookie.com',
            'https://w.soundcloud.com',
            'https://open.spotify.com',
          ],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
    }),
  );
  app.use(compression());
  app.use(cookieParser());

  app.enableCors({
    origin: corsOrigins(env),
    credentials: true,
  });

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
      // /files/* is intentionally outside the versioned API (11-architecture.md §3).
      { path: 'files/:publicId', method: RequestMethod.GET },
      { path: 'files/:publicId/:variant', method: RequestMethod.GET },
    ],
  });

  // Every zod DTO built with createZodDto() is validated here; DTOs use
  // .strict() so unknown fields are rejected (11-architecture.md §3).
  app.useGlobalPipes(new ZodValidationPipe());

  app.useGlobalFilters(new HttpExceptionFilter());

  // B0-2: Swagger's Express routes are registered outside Nest's guard
  // pipeline, so SessionGuard never covers them — mounting this
  // unconditionally published the full admin surface (invite, reset,
  // mail-settings shapes) at /api/docs in every environment, including
  // production. Gating it behind the session cookie instead would be worse:
  // the strict CSP above (no 'unsafe-inline') already breaks Swagger UI's
  // inline bootstrap script, so an authenticated /api/docs in production
  // would just be a blank page that still serves the underlying JSON.
  // scripts/export-openapi.mjs builds its own document directly and never
  // goes through this file, so npm run openapi is unaffected.
  if (env.NODE_ENV !== 'production') {
    const raw = SwaggerModule.createDocument(app, buildSwaggerConfig(env));
    // B3-1: fixNullableStringSchemas() must run before cleanupOpenApiDoc()
    // — the latter is nestjs-zod's own required post-processor (strips
    // internal x-nestjs_zod-* markers it uses to carry metadata through
    // schema generation) but it strips the empty-type marker without
    // fixing the array-of-string shape it was recording, so this repairs
    // that first while the marker is still there to detect it by.
    const document = cleanupOpenApiDoc(fixNullableStringSchemas(raw));
    SwaggerModule.setup('api/docs', app, document);
  } else {
    Logger.log('Swagger UI disabled (NODE_ENV=production)', 'Bootstrap');
  }

  // AFRICA-FIX H2: say where files live, once, and shout if a deploy would orphan them.
  const storage = resolveStorageRoot(env.STORAGE_ROOT);
  Logger.log(`STORAGE_ROOT resolves to ${storage.absolutePath}`, 'Bootstrap');
  const storageProblem = storageRootProblem(storage, env.NODE_ENV);
  if (storageProblem) Logger.error(storageProblem, undefined, 'Bootstrap');

  // SIGTERM (docker stop, a redeploy) closes the DB pool and timers instead of cutting them off.
  app.enableShutdownHooks();
  await app.listen(env.PORT);
}

// Not a top-level `await bootstrap()`: Hostinger's Node.js hosting runs the
// app under LiteSpeed, whose /usr/local/lsws/fcgi-bin/lsnode.js `require()`s
// this file. Node can require() an ESM graph, but not one containing a
// top-level await — it throws ERR_REQUIRE_ASYNC_MODULE before a single line
// of bootstrap() runs, and the only symptom is a 503 with that error in the
// runtime log. Calling it and catching keeps the same crash-on-failure
// behaviour (loadEnv already process.exit(1)s on a bad env) without putting
// an await in the module graph. Do not 'simplify' this back.
bootstrap().catch((err: unknown) => {
  Logger.error(err instanceof Error ? (err.stack ?? err.message) : String(err), 'Bootstrap');
  process.exit(1);
});
