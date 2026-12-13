-- ==============================================================================
-- EFA GARDE - HARDENING VUE PUBLIQUE CARTE (EXCLUSION MOT DE PASSE / PIÈCES)
-- - Recrée dynamiquement public.view_pharmacies_garde à partir des colonnes
--   réelles de public.pharmacies, en excluant les champs sensibles
--   (mot_de_passe, piece_url, ifu, numero_ordre).
-- ==============================================================================

DO $$
DECLARE
  col_list TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
  INTO col_list
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'pharmacies'
    AND column_name NOT IN ('mot_de_passe', 'piece_url', 'ifu', 'numero_ordre');

  IF col_list IS NOT NULL AND col_list <> '' THEN
    EXECUTE 'DROP VIEW IF EXISTS public.view_pharmacies_garde';
    EXECUTE 'CREATE VIEW public.view_pharmacies_garde AS SELECT ' || col_list || ' FROM public.pharmacies WHERE is_active = true';
    EXECUTE 'GRANT SELECT ON public.view_pharmacies_garde TO anon, authenticated';
  END IF;
END $$;
