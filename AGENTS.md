<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

# MovieStream — the owner's instructions

This section is mine (Alexus Dafaria). It is the app's own rulebook, read
before any change is made. Edit the words below whenever I want the app built
or upgraded differently — my wording wins over habits or defaults.

## How to work on this app

- MovieStream is a paid streaming service for Ugandan customers. Money in UGX.
  Never break checkout, the subscription gate, or the admin dashboard.
- Keep the existing design: dark premium look, red accents, the current
  headers, footers, cards and rows. Upgrade things — don't replace them.
- Don't invent fake buttons, mock data, or "coming soon" placeholders. If
  something can't really work yet, say so plainly instead of faking it.
- Every change must leave the app building and the tests passing. Run the
  tests before calling a change done.
- Tell me in plain words what you changed and what you could not check.

## Money and access rules (never relax these)

- A subscription starts only after MarzPay confirms the payment.
- Plans: UGX 3,000 weekly, UGX 12,000 monthly, UGX 100,000 yearly. Prices live
  in the database plans table — change them there, not in the page code.
- Free visitors get a 2-minute preview of each movie or episode, counted on
  the server. After that, playback stops and they are shown the subscribe
  prompt.
- Downloading and full playback require an active premium plan, checked on the
  server every time — not just hidden in the interface.
- Cancelling keeps premium until the original expiry date.

## Content rules

- Only stream titles I own or have written permission for. Do not sync or
  import films, series, or video links from MumoWatch or any other service
  without a distribution licence for those specific titles.
- New catalogue content goes in through Admin → Movies or the bulk import,
  with videos uploaded to my Bunny Stream library.

## Secrets and credentials

- Bunny Stream: `BUNNY_STREAM_LIBRARY_ID`, `BUNNY_STREAM_API_KEY`,
  `BUNNY_STREAM_CDN_HOSTNAME` — stored in Project Settings → Secrets, used
  only on the server. Never in browser code, never in a public request.
- MarzPay: `MARZPAY_API_KEY`, `MARZPAY_API_SECRET` — same rule.
- Never print, log, or paste a secret value into chat, the repo, or the app.

## Where things live

- Pages: `src/routes/` (movie and series detail, plans, search, account).
- MovieStream pieces: `src/components/ms/` (player, header, cards, admin).
- Server logic: `src/lib/` — Bunny (`bunny.functions.ts`), payments
  (`marzpay.server.ts`, `payments.functions.ts`), access rules
  (`access.server.ts`, `subscription-rules.ts`).
- Admin area: `src/routes/_authenticated/admin*` and `src/components/ms/admin/`.

## My upgrade list

Write what I want next here. Newest at the top.

- [ ] Turn on token security in the Bunny library and sign playback links, so
      the raw video address can't be copied during a free preview.
- [ ] Test a real MarzPay payment end to end (sandbox first, then live).
- [ ] Load the Blender open movies (Big Buck Bunny, Sintel, Tears of Steel,
      Spring) as the first licensed titles in the catalogue.
- [ ]

## Notes to myself

Anything I want remembered long-term: tone, colours, wording, what I rejected.

-
