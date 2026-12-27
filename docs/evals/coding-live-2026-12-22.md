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

The same four jobs again while the independent review went on (runs 2 and 3 measured the code before the review's fixes, run 4 the
code with them, runs 5 and 6 also with what the run before had shown):

| Job | Run 3: fe50566a, 2026-12-23 08:42Z | Run 4: 36230c5c, 2026-12-24 05:23Z | Run 5: f53a5fb9, 2026-12-24 09:53Z | Run 6: 18636aeb, 2026-12-24 19:55Z |
|-|-|-|-|-|
| t1 | PASS 12/12, done, 227 s, 38 calls (23 refused), 1,808,841 characters, 0 questions | FAIL though 12/12: ended with the router's error (E-1543), 468 s, 51 (32), 2,459,806, 0 | FAIL though 12/12: the 900 s ran out, 76 (50), 4,177,776, 18 questions (E-1991) | PASS 12/12, done, 211 s, 39 (23), 1,824,819, 0 |
| t2 | PASS 6/6, done, 318 s, 47 (30), 2,274,398, 0 | PASS 6/6, done, 191 s, 38 (25), 1,726,722, 0 | PASS 6/6, done, 519 s, 57 (33), 3,106,175, 0 | PASS 6/6, done, 392 s, 54 (31), 2,730,339, 7 questions (E-1649) |
| t3 | FAIL 13/14, done: the model changed how the invoice prints, and its own tests did not notice, 631 s, 74 (35), 4,340,474, 0 | PASS 14/14, done, 509 s, 51 (27), 2,652,012, 1 | PASS 14/14, done, 722 s, 53 (32), 2,779,656, 0 | PASS 14/14, done, 396 s, 51 (27), 2,751,619, 0 |
| t4 | FAIL 6/9, incomplete, 412 s, 53 (29), 4,845,967, 0 | FAIL 5/9, incomplete: right files were overwritten after IMPEX sent the work back (E-1990), 530 s, 65 (39), 5,978,935, 0 | FAIL 7/9, incomplete: both files and the reminder right, 320 s, 55 (32), 4,762,819, 0 | FAIL 7/9, incomplete: the same, 187 s, 39 (22), 3,361,885, 0 |
| **total** | **2/4**, 1,588 s, 212 (117), 13,269,680, 0 questions | **2/4**, 1,698 s, 205 (123), 12,817,475, 1 question | **2/4**, 2,461 s, 241 (147), 14,826,426, 18 questions | **3/4**, 1,186 s, 183 (103), 10,668,662, 7 questions |

Six single runs with whatever free models answered that hour: the same job takes a different number of steps each time, so this is no
rate. What the records show for certain:

- **Allowance.** The second run used 170 requests to Kilo in 28 minutes; Kilo allows 200 an hour for one address. On 2026-12-09 one task
  alone used the hour up.
- **Characters.** Every run since the first sends less than it did: 30%, 35%, 37%, 28% and 48% less over the four jobs.
- **What run 4 showed.** Two faults of IMPEX, both older than PR 201: a model hung for a minute, and the router then gave up although
  another model was free again (E-1543); and the check of the chase-invoices playbook sent a finished job back, after which the model
  wrote wrong figures over right files (E-1990). Both are fixed with tests, and run 5 ran with the fixes.
- **What run 5 showed.** Three calls in five were refused and the services were slow, so t1 ran out of time after the work was right. Its 18
  questions had one cause: `node logstat/cli.js` was started in the wrong folder, and a program that is not there counted as one that
  nobody can judge (E-1991, fixed after the run).
- **What run 6 showed.** Three of four passed, and the fourth did all that it can without a key. The 7 questions of t2 had one cause: a step
  began with `cd /tmp`, and work in the shared temporary folder counts as other people's, as on main (E-1649, left as it is).
- **Questions.** The 28 of t1 in run 2 came from the evaluation, which put IMPEX's folder into the temporary folder of the programs (E-1589); in
  real use it never is there.
- **"Incomplete" for t1** came from three calls that had changed nothing: an edit without a path, a file "already exists" that a
  command then wrote, an edit with equal old and new text (E-1587, E-1588).
- **t4 is rightly incomplete in every run.** The four email drafts were held, because no model that keeps mail private works without a
  key (ADR-0221); it cannot pass here. In run 2 the files and the reminder were right. Seven of its 30 steps went to a folder it guessed (E-1640, E-1641).
- **What is left in t4's cost:** 71,101 characters of tool descriptions with every call (78 tools). "Overdue orders" loads the data
  (12.8K), workspace (11.3K), business (10.4K) and schedule (8.7K) groups; the words belong to everyday jobs, so they were not changed here.
