// What never goes into the environment of a program IMPEX starts, beyond the key/token/secret names (ADR-0035).
/**
 * E-443 (ADR-0284): names that hold a password or a connection string with one: `SMTP_PASS`, `MYSQL_PWD` (not `PWD`, the
 * current folder), `DATABASE_URL`, `SENTRY_DSN`. A value that is a URL with a user and password (`redis://u:p@host`) is
 * dropped whatever its name.
 */
export const CREDENTIAL_NAME = /(?:^|_)PASS$|_PWD$|(?:^|_)DSN$|(?:^|_)DATABASE_URL$/i;
export const URL_WITH_PASSWORD = /^\s*[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]*@/i;
