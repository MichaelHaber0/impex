# Coding tasks on live free models, before and after PR 201 (E-320)

`npm run eval:coding:live` in an isolated cloud container: keyless services only (Kilo and OVHcloud), autonomy `auto`, computer
control on, mock mailbox, nothing sent, $0. Four jobs, graded by hidden tests. The scripts of the run were written by free models, so
it had its own user, no home folder, no project files, and the owner's name was replaced. **Never run it on the owner's PC.**

| Job | Before: main 04699b35, 2026-12-22 23:22Z | With PR 201 at f3c4efdd, 2026-12-23 04:10Z |
|-|-|-|
| t1 small tested tool | PASS 12/12, done, 365 s, 65 calls (33 refused), 4,406,795 characters, 13 questions | PASS 12/12, incomplete, 691 s, 75 (35), 4,739,901, 28 questions |
| t2 find and fix a bug | PASS 6/6, done, 178 s, 44 (27), 2,175,374, 2 questions | PASS 6/6, done, 191 s, 39 (23), 1,757,000, 0 questions |
| t3 a feature in several files | PASS 14/14, incomplete, 454 s, 78 (37), 4,550,185, 22 questions | PASS 14/14, done, 458 s, 59 (31), 3,271,473, 0 questions |
| t4 overdue invoices | FAIL 7/9, incomplete, 644 s, 97 (40), 9,335,921, 29 questions | FAIL 7/9, incomplete, 312 s, 51 (23), 4,580,896, 0 questions |
| **total** | **3/4**, 1,641 s, 284 (137), 20,468,275, 66 questions | **3/4**, 1,652 s, 224 (112), 14,349,270, 28 questions |

One run each: the services were slower on the second evening, and the same job takes a different number of steps each time. So this is
no rate, and t1 did not get cheaper. What the records show for certain:

- **Allowance.** The second run used 170 requests to Kilo in 28 minutes; Kilo allows 200 an hour for one address. On 2026-12-09 one task
  alone used the hour up.
- **Questions.** The 28 of t1 came from the evaluation, which put IMPEX's folder into the temporary folder of the programs (E-1589); in
  real use it never is there.
- **"Incomplete" for t1** came from three calls that had changed nothing: an edit without a path, a file "already exists" that a
  command then wrote, an edit with equal old and new text (E-1587, E-1588).
- **t4 is rightly incomplete.** The files and the reminder were right; the four email drafts were held, because no model that keeps
  mail private works without a key (ADR-0221). Seven of its 30 steps went to a folder it guessed (E-1640, E-1641).
- **What is left in t4's cost:** 71,101 characters of tool descriptions with every call (78 tools). "Overdue orders" loads the data
  (12.8K), workspace (11.3K), business (10.4K) and schedule (8.7K) groups; the words belong to everyday jobs, so they were not changed here.
