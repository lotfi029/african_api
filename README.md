<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Frontend integration (dev)

The Angular admin app must **not** be pointed at this API via CORS in
development. Use Angular's `proxy.conf.json` to forward `/api` and `/files`
to `http://localhost:3900` (or your `PORT`), so the browser sees one origin,
the same way Nginx does in production:

```jsonc
// angular.json's dev-server options, or ng serve --proxy-config proxy.conf.json
{
  "/api": { "target": "http://localhost:3900", "secure": false },
  "/files": { "target": "http://localhost:3900", "secure": false }
}
```

Two reasons this isn't just a style preference:

- Session cookies are `httpOnly; Secure; SameSite=Strict`. Same-origin makes
  them work with no special cases; cross-origin would need
  `credentials: 'include'` everywhere, an explicit CORS origin allow-list,
  and `X-CSRF-Token` added to `Access-Control-Allow-Headers` — a permanent
  extra surface for something a proxy avoids entirely.
- A `Secure` cookie over plain `http://localhost` works in Chrome (localhost
  is a secure context) but **not in Safari**. The proxy sidesteps that class
  of "works on my machine" bug.

`CORS_ORIGINS` in `.env` stays configured for the deployed staging domain
only — it is not meant to ever list `localhost:4200`.

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

The API is deployed to Hostinger Node.js hosting at
`api.africadawah.org`, from branch `main` via Git auto-deployment — a merge to
`main` is a release.

Read **[DEPLOYMENT-HOSTINGER.md](DEPLOYMENT-HOSTINGER.md)** before touching a
deploy. It covers the host constraints the code has to accommodate (no
top-level `await` in the entry file, an absolute `STORAGE_ROOT` outside the
per-build directory, MariaDB collation, why `npm run migrate` cannot run
there), the full environment variable set, and how to verify a deploy rather
than assume it worked.

### Database and deployment scripts

Local ones refuse a non-local `DATABASE_URL` host; production ones read
`.env.production.local`, never `.env`. Your local `.env` must never hold the
production `DATABASE_URL` — that is how `migrations/dev/` reached the live site
on 29 Sep 2026 (doc 43, doc 45 §1).

| Script | What it does |
|---|---|
| `npm run migrate` | Applies pending `migrations/*.sql` to the local database (build first; `migrations/dev/` only for a local host). |
| `npm run db:reset` | Drops and recreates the local database, then migrates it. |
| `npm run schema:check` | Diffs the entities against the live schema (build first); clean on MySQL 8 and MariaDB. |
| `npm run smoke` | End-to-end suite against the running local API (`SMOKE_ONLY=<regex>` to filter). |
| `npm run db:prod:verify` | Read-only check of the first production schema import. |
| `npm run db:prod:verify-041` | Read-only check of a deployment against docs/41 — run after every schema deploy. |
| `npm run db:prod:audit-content` | Read-only report of published test/fixture content (writes `docs/43a-…md`). |
| `npm run smoke:prod:041` | **Writes**: one full Beneficiaries round-trip on a deployment, then cleans up (`CONFIRM_PROD_WRITE=yes`). |
| `npm run media:backfill-sanitize` | Strips EXIF from pre-fix image originals in a downloaded `STORAGE_ROOT` copy (dry run unless `--apply`). |

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observer](https://observer.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
