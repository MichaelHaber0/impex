# ADR-0146: Photon Beta owner messaging and public landing routing

(Numbered ADR-0111 on PR #85; renumbered 0146 on merge because main already had ADR-0111, Ollama native API: E-235.)

Updated 2026-12-07. Status proposed. Owner messaging is tested with a simulated Photon API and model.

## Owner setup

1. Create a shared iMessage assignment for your phone in your Photon Beta project.
2. Subscribe a project webhook to `message.received`. Set the destination to `https://theimpex.duckdns.org/photon/webhook`. The [Caddy handler](../../deploy/impex-photon.caddy) proxies only POST on that path to the owner process on loopback port 7700.
3. In the authenticated owner dashboard, unlock the IMPEX vault and open **Connectors → Photon Beta iMessage**. Enter `PHOTON_PROJECT_ID`, `PHOTON_PROJECT_API_KEY`, `PHOTON_WEBHOOK_SECRET`, and your assigned phone. The project key needs the permissions for listing assignments, sending and acknowledging messages, typing, and reading or uploading attachments. IMPEX stores credentials in its vault.
4. Tap **Connect iMessage** and send the ten-minute pairing phrase from your assigned number. Use the displayed number and phrase if Messages leaves the body blank. Use a blue iMessage. The challenge binds the project, expected line and sender, both participant IDs, and direct conversation. The form shows when pairing succeeds.
5. Send a normal text. Start with a harmless reply test on a real phone and verify it in the same conversation. **Disconnect** deletes the local pairing. Manage provider resources in Photon.

The owner authorized removal of the IMPEX Photon billing gate on 2026-12-07. Photon usage can incur charges under the selected plan. This change does not override approval, voice-model, model-budget, or privacy settings elsewhere in IMPEX.

## Processing and recovery

The official Photon Beta SDK verifies the original webhook bytes and signature freshness. SQLite accepts a receipt and enqueues matching messages together. Receipts use scoped hashes for event and message IDs. Pending message text or attachment references are stored in the owner's local runtime database and removed when claimed. The channel claims before submitting a message to the existing owner ChatHub. A crash between claim and dispatch can lose the claimed message. It is never replayed automatically. Explicit commands and approvals use the same ChatHub path as other owner chat surfaces. Send attempts carry an SDK idempotency key. An ambiguous send is logged without automatically retrying it.

The owner channel supplies text replies, typing and read signals, bounded file transfer, images, voice-note transcription via an available IMPEX voice engine, native M4A/CAF sends, and notifications through the existing notifier. The scheduler and goal engine continue to use their existing approval policies. Group events, SMS events and events outside the paired direct conversation do not enter the owner agent.

## Public landing and owner web access

The public HTTP service serves the paper-and-pencil landing page at `/messages-landing`. The [landing matcher](../../deploy/impex-messages-landing.caddy) routes the apex URL there and keeps the signed Photon webhook route separate. The public host exposes only landing assets and the webhook. Before enabling the matcher, move the existing authenticated owner dashboard to a separate HTTPS host such as `owner.theimpex.duckdns.org`. Preserve its access controls and check its trusted hosts, cookies, app URL, and health monitoring. Confirm from the owner host that the chat and approvals work. Confirm from the public host that owner API and chat paths return 404. Keep a Caddy rollback copy and validate the combined config before reloading it.

Public one-tap iMessage enrollment requires a Photon destination that can receive a first message from an unassigned sender. The current managed shared line requires a known phone handle before assignment and a first text from that handle. Its owner webhook has access to the private owner runtime. A public signup flow also requires a separate Photon destination and tenant router in the public runtime, with account isolation and explicit setup of provider resources. The public landing shows that signups are closed until that route exists. [Shared-line quickstart](https://photon.codes/docs/beta/get-started/imessage) · [Assignment API](https://photon.codes/docs/beta/api-reference/shared-line-assignments/create-shared-line-assignment.md)
