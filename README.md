# GeoAttend

Geofenced attendance for iOS + Android (Expo/React Native), admin web dashboard (Vite/React), backend on Supabase.

```
supabase/migrations/0001_init.sql   database, geofence checks, RLS, analytics
mobile/                             employee app (iOS + Android)
admin/                              admin dashboard (web)
```

## Rules implemented
| | UK (Telford) | India |
|---|---|---|
| Sign-in | tap button, **only inside geofence** | tap button, **only inside geofence** |
| Sign-out | tap button, inside geofence (admin can relax) | same |
| Route tracking | off | on, between sign-in and sign-out (offline-buffered) |
| Records | time, date, lat/lng, distance from office, for in and out | same + route points |

Geofence is checked **on the server** (`sign_in` / `sign_out` SQL functions), not just in the app.
Default radius is **25 m = 50 m diameter**. GPS is rejected if accuracy is worse than `max_accuracy_m` (30 m default).

## Setup (about 30 min)
1. Create a free project at supabase.com. SQL editor: paste and run `supabase/migrations/0001_init.sql`.
2. Authentication > Users > Add user: create yourself, then in SQL editor:
   `update profiles set role='admin' where id = (select id from auth.users where email='you@company.com');`
3. Admin: `cd admin && cp .env.example .env` (fill URL + anon key) `&& npm run dev`.
   Offices page: create the Telford office (click the map on the building), and an India office.
   Employees page: assign each employee an office.
4. Mobile: `cd mobile && cp .env.example .env`, fill the same values, `npx expo start`.
   Background route tracking needs a real build, not Expo Go: `npx eas build --profile development --platform android`.
5. Deploy admin free: Cloudflare Pages / Netlify / Vercel (build `npm run build`, output `dist`, set the 2 env vars).
6. Bulk employee creation (admin page "Add employees") needs one Edge Function deployed:
   `npm i -g supabase && supabase login && supabase link --project-ref YOUR_REF && supabase functions deploy bulk-invite`
   (service-role key stays server-side; free tier allows 500k calls/month). Temporary passwords are shown once; tell staff to change them.
7. Free-tier housekeeping: enable pg_cron and add the purge job in the SQL file's last comment.

## Admin & app features
- Admin: separate **UK** and **India** office settings (UK has no route tracking), a region filter on Today, Attendance, Reports, Employees and Requests, and a Requests page to approve or reject leave, half-day and correction requests.
- Employee app: monthly calendar (colour-coded), month summary (present/absent/late/short, hours vs target), day details, and leave/half-day/correction requests with status.
- Run `supabase/migrations/0002_requests.sql` after `0001_init.sql` to enable requests.

## Cost
| Item | Cost |
|---|---|
| Supabase free (500 MB DB, 50k users) | £0 (pauses after 7 days idle; Pro is $25/mo, fine to start free) |
| GPS, geofence maths, route recording | £0 (phone sensor, no Google API) |
| Maps in admin: OpenStreetMap tiles + Leaflet | £0 (OSM asks for light use only; for heavier use switch to MapTiler/Stadia free tier) |
| Admin hosting (Cloudflare Pages etc.) | £0 |
| Google Play developer account | $25 one-time |
| Apple Developer Program (required for iOS) | $99/year |
| **Realistic total** | **about $25 once + $99/yr** |

Avoid: Google Maps / Directions / Roads APIs and Google geofencing. They are billed per request and not needed here.

## Storage estimate (India tracking)
1 point/min x 9 h x ~100 B = ~55 KB/employee/day. 100 employees = about 165 MB/month, so keep 60 days of route points (purge job) to stay under 500 MB.

## Privacy / legal (do this before launch)
- UK: UK GDPR. Tell staff in writing what is collected and why, keep it proportionate (location only when signing in; route only India office hours), and document it (DPIA is advisable for continuous tracking).
- India: DPDP Act 2023 requires notice and consent for location data. Track only between manual sign-in and sign-out; the app shows an Android notification / iOS blue bar while tracking.
- Mock-location apps: the app blocks Android's `mocked` flag; the server also checks accuracy. Not bulletproof, since a rooted phone can spoof.

## Known limits
- Phone GPS indoors is often 10-30 m off; a 25 m radius may reject genuine sign-ins inside big buildings. Test on site, then widen the radius or raise max accuracy.
- Android battery savers may kill background tracking; staff should set the app to "Unrestricted" battery use.
- Accounts made via "Add employees" are forced to set a new password on first login (flag `must_change_password` in user metadata). This is a usability guard, not a security control: a user could clear their own metadata flag, which is harmless since they still need valid credentials.
