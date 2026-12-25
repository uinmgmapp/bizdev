# Business development · uinmgm workplace

The Business Development platform, served at https://uinmgmapp.github.io/bizdev/ (same site as the Application Portal, so the sign-in carries over).

Access is given in Admin > Employees > Access, platform `bizdev`, with a role:
- `sales` (Sales and Market): their own leads and activities, and their team's when they are a supervisor.
- `implementation`: customers, contacts and activities.
- `salesadmin` (Sales Administration) and `head` (BD head; admins count as head): everything.

Part 1 (live): customers (shared, no duplicate names), contacts, leads with a pipeline (new, contacted, qualified, proposal, negotiation, won, lost with a reason), activities (calls, visits, meetings, emails, demos, notes) with next steps that drive My work, and a dashboard with pipeline value, win rate and lead sources.

Next: quotations with cost structure and approval, negotiation to contract and closing, implementation, and Sales Administration tools.

Data lives in the core Supabase project (uinmgm-core), schema `bd`. `src/shared` is copied from `packages/shared` in uinmgmapp/uinmgmapp.github.io. Build: `npm ci && npm run build`. Pushing to main publishes through GitHub Actions (Pages needs the repository to be public).
