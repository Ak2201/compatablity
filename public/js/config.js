// Supabase project settings. Paste from: Supabase dashboard -> Project Settings -> API.
// The URL and anon key are public by design. Row Level Security (supabase/migrations) protects the data.
// On localhost the app uses the local Supabase stack (supabase start). The local anon key is the
// public demo key printed by `supabase status`; it is not a secret.
const LOCAL = typeof location !== 'undefined' && ['localhost', '127.0.0.1'].includes(location.hostname);

export const SUPABASE_URL = LOCAL ? 'http://127.0.0.1:55321' : 'https://xnbntcbjqekzlvlrstjx.supabase.co';
export const SUPABASE_ANON_KEY = LOCAL
  ? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
  : 'sb_publishable_ZN3I1gFBH9FOnPcr3SZzSA_VCp9wtE0';

// The app shows a setup screen until both are filled in.
export const CONFIG_READY = !(SUPABASE_URL.startsWith('REPLACE_ME') || SUPABASE_ANON_KEY.startsWith('REPLACE_ME'));
