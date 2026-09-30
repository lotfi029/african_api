/**
 * `meetings.meeting_year`'s generated-column expression, exactly as TypeORM
 * should expect it. Shared by the entity (`asExpression`) and by
 * scripts/migrate.mjs, which writes it into `typeorm_metadata` — no imports,
 * so the migration runner can load the compiled file without booting Nest.
 *
 * TypeORM's schema reader never looks at
 * information_schema.COLUMNS.GENERATION_EXPRESSION for this (its own source
 * says it "cannot rely on" it, because every server formats it differently):
 * it compares the entity's `asExpression` with the `typeorm_metadata` row. So
 * the row must hold THIS string, whatever the server echoes. MariaDB (10.11,
 * 11.8) echoes it back verbatim, which is why it reads the way it does;
 * MySQL 8 echoes its own form, which no longer matters (doc 43 T1).
 *
 * Changing the expression in 001_schema.sql means changing this string too —
 * `npm run schema:check` is what notices if they drift apart.
 */
export const MEETING_YEAR_AS_EXPRESSION = 'cast(year(`held_on`) as char(4) charset utf8mb4)';
