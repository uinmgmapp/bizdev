# Business development · uinmgm workplace

The Business Development platform, served at https://uinmgmapp.github.io/bizdev/ (same site as the Application Portal, so the sign-in carries over).

Access is given in Admin > Employees > Access, platform `bizdev`, with a role:
- `sales` (Sales and Market): their own leads and activities, and their team's when they are a supervisor.
- `implementation`: customers, contacts and activities.
- `salesadmin` (Sales Administration) and `head` (BD head; admins count as head): everything.

Part 1 (live): customers (shared, no duplicate names), contacts, leads with a pipeline (new, contacted, qualified, proposal, negotiation, won, lost with a reason), activities (calls, visits, meetings, emails, demos, notes) with next steps that drive My work, and a dashboard with pipeline value, win rate and lead sources.

Part 2 (live): quotations on a lead with a cost structure (cost types, unit cost and price, supplier, lines hidden from the customer), overhead and margin, approval by the BD head when the margin or price passes the limits in Settings, versions, sent, accepted or declined, and a printable A4 quotation. The BD head changes cost types, overhead, margins, approval limits, VAT and the print header in Settings.

Catalog (live): products and services with their cost per unit and an optional cost breakdown into parts (device, licences, man-days). Sales Administration and the BD head keep it. In a quotation, Add from catalog brings items in with their costs (an item with parts becomes one line per part, printed as one row under the item name), the total cost and the price for the target margin show before any price is set, and prices can be set line by line, at the target margin, or as a total spread over the lines.

Part 3 (live): Close as won makes a contract from the lead (and its sent quotation), with the customer reference, value, dates and a renewal reminder; recording it as signed with the signed file (private bucket bd-contracts) marks the lead won. Contracts are handed over to Implementation, who accept them. Renewals due show in My work; Renew makes the next period as a draft. Lost leads keep a reason category and competitor.

Part 5 (live): Sales admin page with Documents (to get from or send to customers, with status, due date, who chases it and the file), Follow-ups (dated reminders in a person's My work), Customer feedback (three questions: satisfaction 1-5, recommend 0-10, sales team 1-5; due 14 days after handover) and Lead analysis (by period: new, won, lost, win rate, days to win, by salesperson, source, lost reason and competitor, CSV).

Implementation waits for the Project Management platform (user's choice); the contract handover is the hand-off point.

Data lives in the core Supabase project (uinmgm-core), schema `bd`. `src/shared` is copied from `packages/shared` in uinmgmapp/uinmgmapp.github.io. Build: `npm ci && npm run build`. Pushing to main publishes through GitHub Actions (Pages needs the repository to be public).
