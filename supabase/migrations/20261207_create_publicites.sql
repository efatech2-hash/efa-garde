-- ==============================================================================
-- EFA GARDE - TABLE `public.publicites` (Gestion Publicités Automatique)
-- - Création de la table avec dates début/fin, statut actif, position, note_tarif
-- - RLS : lecture publique uniquement pour les pubs actives dans leur période,
--         lecture complète et écriture (INSERT/UPDATE/DELETE) réservées à l'admin
-- - Realtime activé pour synchronisation instantanée
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.publicites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  titre TEXT NOT NULL,
  entreprise TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  lien TEXT NOT NULL DEFAULT '',
  date_debut DATE NOT NULL DEFAULT CURRENT_DATE,
  date_fin DATE NOT NULL DEFAULT (CURRENT_DATE + INTERVAL '30 days')::date,
  actif BOOLEAN NOT NULL DEFAULT true,
  position TEXT NOT NULL DEFAULT 'espace_pub'
    CHECK (position IN ('accueil', 'espace_pub', 'pharmacie')),
  note_tarif TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index pour optimiser le tri et le filtrage des publicités actives
CREATE INDEX IF NOT EXISTS idx_publicites_active_dates
  ON public.publicites (actif, date_debut, date_fin);

CREATE INDEX IF NOT EXISTS idx_publicites_position
  ON public.publicites (position);

-- Activation Row Level Security (RLS)
ALTER TABLE public.publicites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "publicites_select_active" ON public.publicites;
DROP POLICY IF EXISTS "publicites_admin_all" ON public.publicites;

-- 1. Lecture publique : uniquement les pubs actives dans l'intervalle [date_debut, date_fin]
CREATE POLICY "publicites_select_active"
  ON public.publicites
  FOR SELECT
  TO public, anon, authenticated
  USING (
    actif = true
    AND CURRENT_DATE >= date_debut
    AND CURRENT_DATE <= date_fin
  );

-- 2. Accès complet (lecture toutes pubs + ajout/modification/suppression) pour l'admin
CREATE POLICY "publicites_admin_all"
  ON public.publicites
  FOR ALL
  TO authenticated
  USING (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'efatech2@gmail.com'
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'efatech2@gmail.com'
    OR auth.role() = 'service_role'
  );

-- Droits SQL explicites
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON TABLE public.publicites TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.publicites TO authenticated;

-- Realtime activé sur la table publicites
ALTER TABLE public.publicites REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.publicites;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
