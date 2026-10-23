import { auth } from './auth.js';
// Trocamos a CDN esm.sh pela jsdelivr
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm";

const SUPABASE_URL = "https://akfwjvlwhvdabwgjbobi.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_JuyfXKDPMxjjhO5c9CUvLg_lnvEAe89";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    {
        // Requer Firebase habilitado em Third-party Auth no painel Supabase.
        accessToken: async () => auth.currentUser ? auth.currentUser.getIdToken() : null,
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    }
);