# Saunders Business OS dry run: readout on the server, 2026-12-05

Run on the Oracle server's live data on 2026-12-05 at about 22:50Z, after main e1852cc was deployed there:
`npm run --silent eval:business:readout -- saunders` (read-only: it works on a temporary copy of `businesses/`; counts only,
no `--show-recipients`). The text below is its output as printed. It holds no address.

```
Business OS readout: Saunders Wholesale (saunders): on, advisory, dry run, email provider brevo
Not running fully: in dry run: no real provider is used; in advisory mode; campaign template not approved; historical customers not confirmed for marketing.

Gates in front of today's campaign (in the order the code checks them):
  open   email provider: brevo is set
  HOLDS  dry run: in dry run: a real provider is never used, every send is refused before it is prepared
  open   deliverability pause: not paused
  HOLDS  approved template: template 4 is not approved by the owner
  HOLDS  policy: send: deny: Saunders Wholesale is in advisory mode: recommended to the owner, not done.
  HOLDS  policy: add contacts to the provider: deny: Saunders Wholesale is in advisory mode: recommended to the owner, not done.

What it did in the last 7 days: cycles refused 4; campaigns none; events job_queued 481, job_done 481, leads_discovered 2, cycle_run 4, policy_deny 4, order_imported 225, improve_run 3.
  refused 4x: Saunders Wholesale is in advisory mode: recommended to the owner, not done.

On file: 536 customers (140 buyers, 389 prospective), 560 signups, 0 researched prospects, 0 suppressed, 134 follow-ups due. Past customers confirmed for marketing: no.

If the owner activated it now (switched on, out of dry run, template approved, send permission; his rules, exclusions and consent answer kept):
  Day A, people who asked to hear from the business and have not bought: 389 considered, 0 would get the approved template (nothing: Nobody eligible to receive it today.).
    skipped: historical contact: the owner has not confirmed marketing use of this data 122, no email address 267
  Day B, customers: reorders due first, then recent, frequent and valuable buyers: 140 considered, 0 would get the approved template (nothing: Nobody eligible to receive it today.).
    skipped: historical contact: the owner has not confirmed marketing use of this data 140
```

## What it means

- Nothing was sent and nothing could have been: the dry run, advisory mode, the unapproved template and the policy each hold
  every send on their own.
- Even with every gate opened today, Saunders would email **nobody**. 262 of the 529 people considered (122 prospects, all 140
  buyers) wait for one owner answer: may the historical customer data be used for marketing. The other 267 prospects have no
  email address on file.
- Before go-live the owner decides: the marketing-use confirmation for past customers, the approval of template 4, and
  switching off dry run and advisory mode. Rerun this readout after each change to see who a send would reach.
