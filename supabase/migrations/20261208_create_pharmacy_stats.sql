-- ==============================================================================
-- EFA GARDE - TABLE `public.pharmacy_stats` (Vraies statistiques contacts patients)
-- - Enregistre chaque contact réel client -> pharmacie (type: 'chat' | 'appel')
-- - RLS :
--     * SELECT : pharmacie propriétaire uniquement (ou SuperAdmin)
--     * INSERT : clients (anon / authenticated) lors d'une vraie action chat/appel
-- - Realtime activé pour mise à jour en direct du tableau de bord pharmacien
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.pharmacy_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id TEXT NOT NULL,
  client_id TEXT,
  conversation_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('chat', 'appel')),
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_stats_pharmacy_date
  ON public.pharmacy_stats (pharmacy_id, date DESC);

CREATE INDEX IF NOT EXISTS idx_pharmacy_stats_pharmacy_created
  ON public.pharmacy_stats (pharmacy_id, created_at DESC);

-- Activation Row Level Security (RLS)
ALTER TABLE public.pharmacy_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pharmacy_stats_select_owner" ON public.pharmacy_stats;
DROP POLICY IF EXISTS "pharmacy_stats_insert_client" ON public.pharmacy_stats;

-- 1. Lecture : pharmacie propriétaire uniquement (ou SuperAdmin / service_role)
CREATE POLICY "pharmacy_stats_select_owner"
  ON public.pharmacy_stats
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.pharmacies p
      WHERE p.id::text = pharmacy_stats.pharmacy_id
        AND (
          p.user_id = auth.uid()
          OR lower(coalesce(p.email_pro, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
        )
    )
    OR coalesce(auth.jwt() -> 'user_metadata' ->> 'pharmacy_id', '') = pharmacy_stats.pharmacy_id
    OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'efatech2@gmail.com'
    OR auth.role() = 'service_role'
  );

-- 2. Écriture : via l'application quand un vrai client ouvre un chat ou clique sur Appeler
CREATE POLICY "pharmacy_stats_insert_client"
  ON public.pharmacy_stats
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    length(trim(pharmacy_id)) > 0
    AND type IN ('chat', 'appel')
    AND date <= (CURRENT_DATE + 1)
  );

-- Droits SQL explicites
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT INSERT ON TABLE public.pharmacy_stats TO anon, authenticated;
GRANT SELECT ON TABLE public.pharmacy_stats TO authenticated;

-- Realtime activé sur pharmacy_stats
ALTER TABLE public.pharmacy_stats REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.pharmacy_stats;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
