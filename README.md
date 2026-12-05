# Tamil Christmas Songbook (Live Group Sync)

Mobile-first Tamil Christmas songbook with offline caching and Supabase Realtime group sync.

## Local Setup

1. Generate `public/songs.json` from `all_pages_combined.txt`:
   ```bash
   python3 parse_songs.py all_pages_combined.txt public/songs.json
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env.local` and fill in your Supabase URL and publishable key (`sb_publishable_…`). Never use a `service_role` or secret key in the client.
4. Run locally (accessible on LAN):
   ```bash
   npm run dev
   ```
5. Build and preview:
   ```bash
   npm run build
   npm run preview
   ```

## Backend & Deployment Setup

### 1. Create Supabase Project
- Create a new Supabase project in the **Mumbai** or **Singapore** region (closest to India).
- Open **SQL Editor** and run `schema.sql` once.
- Optional (for live admin song editing & adding new songs across all devices): run `supabase_songs_migration.sql` in **SQL Editor**.
- Under **Authentication > Providers / Sign In**: disable public sign-ups (**Allow new users to sign up** = OFF).
- Under **Authentication > Users**: create your admin user (email + password).
- In **SQL Editor**, register that user as an admin:
  ```sql
  insert into public.admins select id from auth.users where email = 'you@example.com';
  ```
- Under **Project Settings > API**, copy the **Project URL** (`VITE_SUPABASE_URL`) and **Publishable key** (`VITE_SUPABASE_PUBLISHABLE_KEY`).

### 2. Deploy to Render Static Site
- Connect this repository on Render (uses `render.yaml`: build `npm ci && npm run build`, publish `dist`).
- Set environment variables in the Render dashboard:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`
- Trigger deploy and open the published URL.

## Event-Day Checklist

- Open the site on your phone **once while on good Wi-Fi/4G** so the service worker caches `songs.json` and the Tamil serif font offline.
- Sign in on `#/admin` on the leader's phone and confirm the gold **ADMIN** bar appears.
- Verify **Send my song to everyone** is on (and toggle **Allow suggestions** on or off as needed).
- Open a song and verify a second reader phone receives the `"Open song N / Stay here"` prompt within ~2 seconds.
- Keep the leader phone charged; Screen Wake Lock keeps the lyric page awake while reading.
