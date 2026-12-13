# Maison Miette — cake studio booking starter (v2)

A mobile-responsive cake-gallery storefront + working Supabase-backed booking requests and protected admin dashboard.
**Brand name, example photos, WhatsApp number and booking capacity must be replaced with the client's actual details.**

## What works
- Soft-luxury responsive gallery, filters, customization, sample cakes and animation.
- Public availability **from confirmed production effort points**, when Supabase is configured.
- Request saved as `pending`, with order reference; WhatsApp opens with prefilled message when configured. Customer must tap **Send**. No automatic delivery or confirmation.
- Admin email/password login with Supabase Authentication and allowlisted `studio_admins` records.
- Admin: review requests, change status, set quoted price, date overrides, default production points, lead notice, gallery visibility and additions.
- Server/database enforces capacity when orders transition to confirmed/preparing/ready, even for concurrent admin actions.

## Setup
1. Create a project at supabase.com, choose the nearest suitable region, and run `supabase/schema.sql` in the SQL editor.
2. Go to Supabase > Authentication > Users and add the studio owner's email/password account. Copy the user UUID.
3. In SQL editor run `insert into public.studio_admins(user_id) values('ACTUAL_AUTH_USER_UUID');` (replace UUID).
4. Update `config.js`: project URL, **publishable/anon** key (NOT secret/service_role), verified WhatsApp number in international format without + (e.g. `91...`).
5. Add actual cake photos to Supabase Storage or another image host. Add catalog items through admin.html. Until at least one published catalog item exists, illustrative sample cakes appear.
6. Start a local web server from this folder, e.g. `python -m http.server 8000`, and visit `http://localhost:8000` and `/admin.html`.
7. Deploy as a **static site** to Vercel (or Netlify/Cloudflare Pages). Set the website root to this folder; configure a custom domain and HTTPS.

## Important operating rules
- Pending requests DO NOT reserve capacity. Only confirmed/preparing/ready do.
- Browser does not store private orders; only admin queries can read customer details.
- Never treat a WhatsApp link opening as evidence the customer has sent a message.
- File input currently indicates a reference will be sent **manually** via WhatsApp; no image is uploaded to Supabase.
- Default point estimation based on size/shape is deliberately approximate. Manually refine effort points or introduce bespoke sizing rules before launch.
- Current admin changes status/price but does not yet expose a date/effort edit form. For edge cases use the SQL editor; production UI can add these safely.
- Capacity overrides can be lowered below existing reservations unless business rules prevent this; verify booked points in the admin before reducing the cap.
- Public RPC is open to the internet. Before production add CAPTCHA, bot/rate limiting, monitoring, consent/retention policies, and a tested backup strategy.
- Replace placeholder studio branding, gallery stock images and example fulfilment wording before going live.

## Data model
- `cake_orders`: customer enquiries, status, price and reserved effort points.
- `day_capacity`: per-day closures and overrides.
- `studio_settings`: defaults and minimum advance notice.
- `cake_catalog`: public cake gallery curated from admin.
- `studio_admins`: allowlist of Supabase Auth user UUIDs.
- RPCs: `get_month_availability(p_month)`, `submit_cake_request(p)`.

## Production extensions
- Uploading actual reference photos to private storage via signed upload URLs.
- Google Calendar or ICS synchronization (optional, not the booking source of truth).
- Admin date/effort editing with recalculated capacity and audit log.
- WhatsApp Business Platform for opted-in, approved-template automated confirmations.
- Razorpay advance payments and webhook verification. Never mark paid on client callback alone.
- Delivery zone/pincode checker, data export, privacy policy and retention/deletion tools.
