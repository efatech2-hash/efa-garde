-- Migration: Statut d'abonnement par défaut 'AFFICHAGE_SIMPLE' vs 'ACTIVE'
-- Les nouvelles pharmacies apparaissent sur la carte/liste (nom, quartier, téléphone, horaires)
-- mais le chat et la réception de photos restent bloqués jusqu'à activation manuelle ('ACTIVE') par le Super Admin.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'pharmacies'
      AND column_name = 'subscription_status'
  ) THEN
    ALTER TABLE public.pharmacies
      ALTER COLUMN subscription_status SET DEFAULT 'AFFICHAGE_SIMPLE';
  ELSE
    ALTER TABLE public.pharmacies
      ADD COLUMN subscription_status TEXT DEFAULT 'AFFICHAGE_SIMPLE';
  END IF;
END $$;

-- Normaliser les anciennes valeurs 'inactive' ou NULL vers 'AFFICHAGE_SIMPLE'
UPDATE public.pharmacies
SET subscription_status = 'AFFICHAGE_SIMPLE'
WHERE subscription_status IS NULL
   OR LOWER(TRIM(subscription_status)) = 'inactive';

-- Normaliser les statuts actifs en majuscules 'ACTIVE'
UPDATE public.pharmacies
SET subscription_status = 'ACTIVE'
WHERE LOWER(TRIM(subscription_status)) = 'active';
