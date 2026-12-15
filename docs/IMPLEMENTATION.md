# Fake Cake PRD v2.1 Implementation Plan

Goal: deliver the approved simplified pre-order MVP using Vite, React, TypeScript and Supabase, deployable as static files to Cloudflare Pages.
Spec: docs/PRD-Final-v2.1.md (approved by owner in chat on 2026-11-28).

Architecture: separate application at apps/po-web in the Fake Cake repository. Work is assembled in the writable staging folder and copied as a new directory into the repository. Preserve existing migrations 001–004 and all hosted resources. Use only public Supabase credentials in frontend. Admin RPCs and RLS enforce access; customer uses a separate nonpersistent anonymous client even when an admin is logged in.

Tasks:
- [x] Database: adapted handed-off schema, explicit grants, safe public status access, transactional stock/recipe save, finalization locking, order retry protection; isolated PostgreSQL/PGlite tests pass.
- [x] Customer: PO/menu/zones from Supabase; quantities and delivery form; compressed private proof upload; RPC order submission/retry persisted across reload; confirmation and manual WhatsApp.
- [x] Admin: auth gate; PO lifecycle; order details/proofs/status/bulk/cancel; grouped delivery; inventory and atomic recipe save; purchases/expenses; finance/history/CSV; forms for actual payment/contact details.
- [x] Integrate: production build, typecheck, 32 logic/SQL tests, 6 browser tests and 360px visual check. Delivery: apps/po-web in the Fake Cake repository.
- [ ] Release: dedicated Supabase test project, genuine Auth/Storage/PostgREST checks, multiple-connection concurrency checks, Instagram browser trial and Cloudflare Pages publication.

Global constraints: Indonesian UI, mobile first, no customer accounts, no payment gateway, no driver module, no automated WhatsApp, no public deployment in this task. Prices and quota validated in database. Customer details only admin. No service_role in client. Real owner values required before release. Seed demo data is opt-in.

Preflight interfaces: src/lib/types.ts shared data contracts; src/lib/api.ts exports publicDb/adminDb, loadPublic, loadAdmin, rpc, saveRecipes. Parent owns both and customer application shell; admin worker owns src/pages/Admin.tsx and src/pages/admin.css; DB worker owns supabase/*, tests/database* and docs/DATABASE.md. Shared interfaces are defined before dispatch.

Progress: local implementation verified on 2026-11-28. PRD remains authoritative where schema differs. Tests run only against disposable local data or intercepted browser API responses. No changes to existing migrations or hosted Supabase.

Implementation decisions: retain original application alongside the new standalone build; PRD cancellation rules take precedence over the handed-off SQL's delivered-order restriction; archive ingredients rather than deleting stock history; save stock only when explicitly edited and reject stale expected balances; bind checkout to its selected PO; persist pending order data in browser session storage before RPC; bulk actions operate on confirmed order IDs. Detailed SQL changes are recorded in DATABASE.md.
