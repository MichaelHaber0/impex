// What never goes into the environment of a program IMPEX starts, beyond the key/token/secret names (ADR-0035).
/**
 * E-443 (ADR-0284): names that hold a password or a connection string with one: `SMTP_PASS`, `MYSQL_PWD` (not `PWD`, the
 * current folder), `DATABASE_URL`, `SENTRY_DSN`. A value that is a URL with a user and password (`redis://u:p@host`) is
 * dropped whatever its name.
 */
export const CREDENTIAL_NAME = /(?:^|_)PASS$|_PWD$|(?:^|_)DSN$|(?:^|_)DATABASE_URL$/i;
export const URL_WITH_PASSWORD = /^\s*[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]*@/i;

/**
 * A git setting for every program IMPEX starts (E-2091, ADR-0409): git itself refuses to push to IMPEX's own repository, whatever wrote the command,
 * because what is merged there runs on Michael's server. Fetching stays, and so do his repositories whose name only begins the same (the longest
 * match wins). Not covered: a `pushurl` written out and a program that empties its environment; own-repo.ts reads the commands for those.
 */
export const GIT_WALL: Readonly<Record<string, string>> = (() => {
  const set: [string, string][] = [];
  for (const at of ["https://github.com/", "git@github.com:", "ssh://git@github.com/"]) for (const owner of ["MichaelHaber0", "michaelhaber0"]) {
    set.push(["url./IMPEX-never-writes-to-its-own-repository/.pushInsteadOf", `${at}${owner}/impex`]);
    for (const other of ["impex-", "impex.github"]) set.push([`url.${at}${owner}/${other}.pushInsteadOf`, `${at}${owner}/${other}`]);
  }
  return Object.fromEntries([["GIT_CONFIG_COUNT", String(set.length)], ...set.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]) as Record<string, string>;
})();
