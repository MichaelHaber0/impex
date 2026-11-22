# ADR-0076: no time limit, no "Continue", and the whole internet

Date: 2026-11-21. Status: accepted. Michael: "MAKE NO TIME LIMIT AND MAKE IT stop asking me continue", and "give
impex full access to the internet and be able to find and download github repos".

- **No time limit.** `IMPEX_TASK_TIMEOUT_MS` defaults to 0, meaning none (both .env files set it to 0; the server had
  300000). Step budgets extend by themselves (`IMPEX_AUTO_CONTINUE` defaults to 100000), so a task runs until it is
  done or Michael presses Stop. Only the per-task money limit on a paid model (`IMPEX_TASK_BUDGET_USD`) still stops a
  task; free models cost nothing. The chat no longer shows a "Continue" button. Sub-agents keep their own short limits.
- **The internet.** The GitHub tools now work on the server too (Linux as well as Windows):
  - `github_search`: GITHUB_TOKEN raises the hourly limit if set.
  - `github_read`: reads a repo's file list or any file without cloning it.
  - `install_repo`: third-party install scripts run without IMPEX's keys in their environment.

  `download_file` saves any public file up to 500 MB into workspace/downloads, never runs it, and reports its
  SHA-256. Only private and local addresses stay off limits, so a web page cannot steer IMPEX into its own server or
  the home network.
