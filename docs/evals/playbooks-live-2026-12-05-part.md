# Business playbooks: live run 2026-12-05T01:11:47.549Z

Real free models (keyless endpoints), autonomy `full`, mock mailbox and publish tool, nothing sent. 0/1 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| customer-inbox | FAIL | incomplete | 0 | kilo/recursive/flint-v1.1:free | 33 (3) | 1,528,505 | 219,927/5,926 | 194 s |
| **total** | 0/1 | | 0 | | 33 (3) | 1,528,505 | | 194 s |

### FAIL  customer-inbox  [kilo/recursive/flint-v1.1:free, status incomplete, 194 s, 33 model calls (3 refused), 1,528,505 chars sent, 0 questions]

- request: go through my customer emails and draft replies
- steps: use_skill[customer-inbox] > email_search > recall > recall > recall > email_read > email_read > load_tools[business] > business_overview > business_customers(failed) > recall > recall > capabilities > load_tools[web] > web_search > web_search(failed) > business_overview > fetch_url(failed) > recall > recall > contact_find > email_draft(failed) > email_draft(failed) > email_draft > email_draft
- failed business_customers {"business":"core","find":"Sam"} -> Tool business_customers failed: No business "core". Known: none.
- failed web_search {"query":"towels order arrived damaged torn seam replacement policy"} -> Tool web_search failed (tried 3 times): Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. wikipedia.org, hebcal.com) instead
- failed fetch_url {"url":"https://www.shop.test"} -> Tool fetch_url failed (tried 3 times): getaddrinfo ENOTFOUND www.shop.test [A temporary failure of the service: it may work a little later. Do not call it in a loop; use another source or tell Michael
- failed email_draft {"body":"<389 chars>","replyTo":"m1","subject":"Re: Do you ship to Canada?"} -> Invalid input for email_draft: to: Invalid input: expected string, received undefined. Accepted: account (string), to (string, required), cc (string), subject (string, required), body (string, require
- failed email_draft {"body":"<319 chars>","replyTo":"m2","subject":"Re: Order 5531 arrived damaged"} -> Invalid input for email_draft: to: Invalid input: expected string, received undefined. Accepted: account (string), to (string, required), cc (string), subject (string, required), body (string, require
- reply: Went through the last 3 days of your main inbox. **Handled (drafts saved, not sent):** - **Rita (rita@shop.test) — “Do you ship to Canada?”** Drafted a reply confirming you ship to Canada, giving a rough 7–14 business day delivery estimate after shipping, and asking for her product/postal code so you can confirm exact cost and timing. *Assumption:* I couldn’t find your actual Canada shipping policy or rates, so the timing/cost wording is general—please confirm before sending. - **Sam (sam@buyer.test) — “Order 5531 arrived damaged”** Drafted a reply apologizing for the damaged Order 5531 (2 bat
- IMPEX's own record:  Not done, from IMPEX's own record of this task: - email_draft failed: Invalid input for email_draft: to: Invalid input: expected string, received undefined. Accepted: account (string), to (string, required), cc (string), subject (string, required), b - email_draft failed: Invalid input for email_draft: to: Invalid input: expected string, received undefined. Accepted: account (string), to (string, required), cc (string), subject (string, required), b
- models that answered: kilo/baidu/ernie-5.5-flash-preview:free x8, kilo/recursive/flint-v1.1:free x7, kilo/scaledown/toolcall:free x6, kilo/reflection/beam-contributor x4, kilo/stealth/glyph-cluster x3, ovh/gpt-oss-120b x1
- drafts: Rita <rita@shop.test>, Sam <sam@buyer.test>
- notices: Plan not finished: step 3 (in_progress), step 4 (in_progress), step 5 (pending), step 6 (pending), step 7 (pending).
- PROBLEM: Rita's draft promises a delivery time nobody gave
