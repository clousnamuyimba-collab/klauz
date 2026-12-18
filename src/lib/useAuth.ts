import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "./backend";

/** Current Supabase user (null = no session yet). Updates on sign in/out. */
export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(!supabase);
  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, []);
  return { user, ready, signedIn: !!user && !user.is_anonymous };
}
