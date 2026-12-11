-- ==============================================================================
-- EFA GARDE - HARDENING VUE PUBLIQUE CARTE (EXCLUSION MOT DE PASSE / PIÈCES)
-- - Recrée public.view_pharmacies_garde sans exposer mot_de_passe, piece_url, ifu
-- - Maintient 100% des colonnes attendues par la carte et les abonnements
-- ==============================================================================

DROP VIEW IF EXISTS public.view_pharmacies_garde;
CREATE VIEW public.view_pharmacies_garde AS
SELECT
  id,
  nom,
  quartier,
  adresse,
  phone,
  lat,
  lng,
  is_active,
  is_verified,
  is_garde,
  is_registered,
  is_premium,
  etoile_doree,
  is_always_visible,
  position,
  badge,
  plan,
  prix,
  subscription_plan,
  subscription_status,
  subscription_start_at,
  subscription_end_at,
  subscription_end,
  subscription_days_left,
  photo_url,
  horaires,
  titulaire,
  email_pro,
  created_at,
  updated_at
FROM public.pharmacies
WHERE is_active = true;

GRANT SELECT ON public.view_pharmacies_garde TO anon, authenticated;
