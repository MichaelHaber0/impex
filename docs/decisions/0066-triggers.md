# ADR-0066: triggers ("when X happens, do Y")

Date: 2026-11-21. Status: accepted.

Watches already existed, but each check was a model run. A scheduled job can now carry a trigger instead:
- a web page changes (optionally only the lines with a word);
- a feed gets a new item;
- a new Gmail message matches a search;
- a site goes down (two failed checks in a row) or comes back.

Plain code checks it on the job's schedule (every 15 minutes by default, 5 for uptime), so a quiet trigger costs
nothing. The first check only takes a baseline. When the trigger fires, the job's objective runs with what happened,
passed as quoted data rather than instructions. (Since ADR-0377, 2026-12-23: code holds that run to the job's own words too; before,
only the prompt did, E-1698.) With `notify_only`, Michael simply gets the change without a model run.
Only public http(s) pages can be watched (the same rule as fetch_url). Code: `src/scheduler/triggers.ts`, the runner,
and `schedule_task`'s `trigger` input.
