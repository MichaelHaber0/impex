# Knowledge store at 5,000 notes (ADR-0509), measured 2026-12-31

One process in a cloud container (Linux, Node 24), 5,000 distinct made-up notes over 20 subjects, kept one by one through `store.keep`, then a new store opened over the same file (a restart) and searched. No model, no network. Numbers from one run.

| What | Result |
|-|-|
| File `knowledge.json` | 5.07 MB |
| Keeping one note at 1,000 notes | about 5 ms |
| Keeping one note at 5,000 notes | about 35 ms (the whole file is written each time) |
| Opening the file after a restart and the first search | 1.96 s |
| A search after that, median of 300 | 7.4 ms |
| A search, 95th percentile | 8.6 ms |
| Memory of the process | 210 MB with the test's own data |
| Six searches by hand | five found a note of the right subject and task; "kubernetes cluster monitor" found the right subject and verb but another object (no closer note existed); a question nothing was written about found nothing |

Limits seen: keeping grows with the size of the file, so far above 5,000 notes it would need a store that appends. The store's own cap is 5,000 notes. Search is by words with weights, not by meaning: a question in other words than the note's finds less.
