/*
 * Settings for the Black Belt Prep app. All values are PUBLIC by design (they ship to the browser);
 * Row Level Security in supabase/migration_bbprep.sql protects the data. Never put a server (secret) key here.
 * Same Supabase project and Turnstile widget as the World Class Staff site and the other example.com apps.
 */
window.BP_CONFIG = {
  SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR_SUPABASE_PUBLISHABLE_KEY',
  TURNSTILE_SITE_KEY: 'YOUR_TURNSTILE_SITE_KEY',
  IDLE_SIGNOUT_HOURS: 12,
  TIMEZONE: 'America/Chicago',
};
