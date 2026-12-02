// Supabase client and email sign-in (email + password, where the password is the email). Works in any browser.
// supabase-js pinned to 2.45.4, loaded from jsdelivr (an allowed CDN).
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, CONFIG_READY } from './config.js';

export const supabase = CONFIG_READY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

let uid = null;
let email = null;

// Returns the signed-in user's id, or null. Anonymous users do not count: they cannot be found from another browser.
export async function ensureAuth() {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (user && !user.is_anonymous) {
    uid = user.id;
    email = user.email || null;
    return uid;
  }
  uid = null;
  email = null;
  return null;
}

// The app's sign-in rule: the password is the email address itself (trimmed, lower case).
const normalise = (address) => String(address || '').trim().toLowerCase();

// Signs in with email and password (password = email). If no account exists yet, creates one.
// Returns the signed-in user.
export async function signInOrCreate(address) {
  const email = normalise(address);
  const password = email;
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error && data?.user) return setUser(data.user);
  if (error && !/invalid login credentials/i.test(error.message || '')) throw error;

  // Wrong password or no account. Try to create the account with the same rule.
  const { data: created, error: createError } = await supabase.auth.signUp({ email, password });
  if (createError) {
    if (/already (been )?registered|already exists|user already/i.test(createError.message || '')) {
      throw new Error('This email already has an account with a different password. Use the password you set before, or contact the app owner.');
    }
    throw createError;
  }
  if (!created?.session) {
    throw new Error('Your account was created but needs email confirmation. Turn off "Confirm email" in Supabase under Authentication, then Providers, then Email.');
  }
  return setUser(created.user);
}

// Records the signed-in user so currentUid() works straight after sign-in, before any auth event fires.
function setUser(user) {
  uid = user.id;
  email = user.email || null;
  return user;
}

// If this browser holds an anonymous account (created before email sign-in), returns its id. Otherwise null.
export async function anonymousUserId() {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  return user && user.is_anonymous ? user.id : null;
}

// Attaches an email and the matching password (= email) to the current anonymous account.
// The same account id keeps its sessions and answers.
export async function attachEmail(address) {
  const email = normalise(address);
  const { error } = await supabase.auth.updateUser({ email, password: email });
  if (error) throw error;
}

export async function signOut() {
  await supabase.auth.signOut();
  uid = null;
  email = null;
}

// Fires once the person is signed in (including when they come back from the email link).
export function onSignedIn(callback) {
  return supabase.auth.onAuthStateChange((event, session) => {
    if (session?.user && !session.user.is_anonymous && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
      uid = session.user.id;
      email = session.user.email || null;
      callback(session.user);
    }
  });
}

export const currentUid = () => uid;
export const currentEmail = () => email;
