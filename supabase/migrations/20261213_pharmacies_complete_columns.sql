-- ==============================================================================
-- EFA GARDE - COLONNES COMPLÈTES & PERMISSIONS INSERT SUR PUBLIC.PHARMACIES
-- Corrige l'enregistrement complet depuis le modal "Ajouter une pharmacie"
-- ==============================================================================

ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS tel TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS quartier TEXT DEFAULT 'Lomé',
  ADD COLUMN IF NOT EXISTS adresse TEXT,
  ADD COLUMN IF NOT EXISTS horaires TEXT DEFAULT '24h/24',
  ADD COLUMN IF NOT EXISTS titulaire TEXT,
  ADD COLUMN IF NOT EXISTS ifu TEXT,
  ADD COLUMN IF NOT EXISTS numero_ordre TEXT,
  ADD COLUMN IF NOT EXISTS email_pro TEXT,
  ADD COLUMN IF NOT EXISTS mot_de_passe TEXT,
  ADD COLUMN IF NOT EXISTS photo_url TEXT,
  ADD COLUMN IF NOT EXISTS piece_url TEXT,
  ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'register',
  ADD COLUMN IF NOT EXISTS prix INTEGER DEFAULT 25000,
  ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'AFFICHAGE_SIMPLE',
  ADD COLUMN IF NOT EXISTS is_registered BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_garde BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_online BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_pending BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.pharmacies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Pharmacies all policy" ON public.pharmacies;
CREATE POLICY "Pharmacies all policy" ON public.pharmacies
  FOR ALL
  TO public, anon, authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pharmacies TO anon, authenticated;

-- Rafraîchir le cache schéma PostgREST
NOTIFY pgrst, 'reload schema';
