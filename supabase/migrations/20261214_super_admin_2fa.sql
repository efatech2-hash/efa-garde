-- ==============================================================================
-- EFA GARDE - DOUBLE AUTHENTIFICATION (2FA TOTP) SUPER ADMIN UNIQUEMENT
-- - Table : public.super_admin
--   Colonnes requises :
--     two_factor_secret (TEXT, chiffré AES-256-GCM côté serveur)
--     two_factor_enabled (BOOLEAN, défaut false)
--     two_factor_backup_codes (TEXT[], 8 codes à usage unique, hashés)
-- - Ne touche ni aux pharmacies, ni aux clients.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.super_admin (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  two_factor_secret TEXT,
  two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
  two_factor_backup_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  two_factor_pending_secret TEXT,
  server_key_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.super_admin
  ADD COLUMN IF NOT EXISTS two_factor_secret TEXT,
  ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS two_factor_backup_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS two_factor_pending_secret TEXT,
  ADD COLUMN IF NOT EXISTS server_key_hash TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Si une table public.admins existe déjà, ajouter les mêmes colonnes par compatibilité
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'admins'
  ) THEN
    ALTER TABLE public.admins
      ADD COLUMN IF NOT EXISTS two_factor_secret TEXT,
      ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS two_factor_backup_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_super_admin_email
  ON public.super_admin (email);

ALTER TABLE public.super_admin ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.super_admin FROM anon, authenticated;

DROP POLICY IF EXISTS "super_admin_service_role_only"
  ON public.super_admin;
CREATE POLICY "super_admin_service_role_only"
  ON public.super_admin
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Lecture du statut non-sensible uniquement (aucun secret ni code retourné)
CREATE OR REPLACE FUNCTION public.get_super_admin_2fa_status(
  p_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_enabled BOOLEAN := false;
  v_backup_count INTEGER := 0;
  v_exists BOOLEAN := false;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object(
      'exists', false,
      'two_factor_enabled', false,
      'remaining_backup_codes_count', 0
    );
  END IF;

  SELECT
    true,
    COALESCE(two_factor_enabled, false),
    COALESCE(array_length(two_factor_backup_codes, 1), 0)
  INTO v_exists, v_enabled, v_backup_count
  FROM public.super_admin
  WHERE email = v_email
  LIMIT 1;

  RETURN jsonb_build_object(
    'exists', COALESCE(v_exists, false),
    'two_factor_enabled', COALESCE(v_enabled, false),
    'remaining_backup_codes_count', COALESCE(v_backup_count, 0)
  );
END;
$$;

-- Lecture interne sécurisée des secrets chiffrés (protégée par service_role OU preuve serveur)
CREATE OR REPLACE FUNCTION public.get_super_admin_2fa_record(
  p_email TEXT,
  p_server_proof TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_proof_hash TEXT := encode(sha256(convert_to(coalesce(p_server_proof, ''), 'UTF8')), 'hex');
  v_row public.super_admin%ROWTYPE;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object('exists', false, 'two_factor_enabled', false);
  END IF;

  SELECT *
  INTO v_row
  FROM public.super_admin
  WHERE email = v_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'exists', false,
      'two_factor_enabled', false,
      'remaining_backup_codes_count', 0
    );
  END IF;

  IF v_role <> 'service_role' THEN
    IF v_row.server_key_hash IS NOT NULL AND v_row.server_key_hash <> v_proof_hash THEN
      RAISE EXCEPTION 'Accès non autorisé aux paramètres 2FA';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'exists', true,
    'two_factor_enabled', COALESCE(v_row.two_factor_enabled, false),
    'two_factor_secret', v_row.two_factor_secret,
    'two_factor_pending_secret', v_row.two_factor_pending_secret,
    'remaining_backup_codes_count', COALESCE(array_length(v_row.two_factor_backup_codes, 1), 0)
  );
END;
$$;

-- Enregistre un secret chiffré temporaire pendant le setup (avant validation 6 chiffres)
CREATE OR REPLACE FUNCTION public.upsert_super_admin_2fa_pending(
  p_email TEXT,
  p_pending_secret TEXT,
  p_server_proof TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_proof_hash TEXT := encode(sha256(convert_to(coalesce(p_server_proof, ''), 'UTF8')), 'hex');
  v_row public.super_admin%ROWTYPE;
BEGIN
  IF v_email = '' OR coalesce(p_pending_secret, '') = '' THEN
    RAISE EXCEPTION 'Paramètres invalides';
  END IF;

  SELECT *
  INTO v_row
  FROM public.super_admin
  WHERE email = v_email
  LIMIT 1;

  IF FOUND THEN
    IF v_role <> 'service_role' AND v_row.server_key_hash IS NOT NULL AND v_row.server_key_hash <> v_proof_hash THEN
      RAISE EXCEPTION 'Accès non autorisé';
    END IF;

    IF v_row.two_factor_enabled = true THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_enabled');
    END IF;

    UPDATE public.super_admin
    SET two_factor_pending_secret = p_pending_secret,
        server_key_hash = COALESCE(server_key_hash, v_proof_hash),
        updated_at = NOW()
    WHERE email = v_email;
  ELSE
    INSERT INTO public.super_admin (
      email,
      two_factor_enabled,
      two_factor_pending_secret,
      server_key_hash,
      created_at,
      updated_at
    )
    VALUES (
      v_email,
      false,
      p_pending_secret,
      v_proof_hash,
      NOW(),
      NOW()
    );
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Active définitivement la 2FA avec le secret chiffré et les 8 codes de secours hashés
CREATE OR REPLACE FUNCTION public.activate_super_admin_2fa(
  p_email TEXT,
  p_secret TEXT,
  p_backup_codes TEXT[],
  p_server_proof TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_proof_hash TEXT := encode(sha256(convert_to(coalesce(p_server_proof, ''), 'UTF8')), 'hex');
  v_row public.super_admin%ROWTYPE;
BEGIN
  IF v_email = '' OR coalesce(p_secret, '') = '' THEN
    RAISE EXCEPTION 'Paramètres invalides';
  END IF;

  SELECT *
  INTO v_row
  FROM public.super_admin
  WHERE email = v_email
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.super_admin (
      email,
      two_factor_secret,
      two_factor_enabled,
      two_factor_backup_codes,
      two_factor_pending_secret,
      server_key_hash,
      created_at,
      updated_at
    )
    VALUES (
      v_email,
      p_secret,
      true,
      COALESCE(p_backup_codes, ARRAY[]::TEXT[]),
      NULL,
      v_proof_hash,
      NOW(),
      NOW()
    );
  ELSE
    IF v_role <> 'service_role' AND v_row.server_key_hash IS NOT NULL AND v_row.server_key_hash <> v_proof_hash THEN
      RAISE EXCEPTION 'Accès non autorisé';
    END IF;

    UPDATE public.super_admin
    SET two_factor_secret = p_secret,
        two_factor_enabled = true,
        two_factor_backup_codes = COALESCE(p_backup_codes, ARRAY[]::TEXT[]),
        two_factor_pending_secret = NULL,
        server_key_hash = COALESCE(server_key_hash, v_proof_hash),
        updated_at = NOW()
    WHERE email = v_email;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Vérifie et consomme un code de secours à usage unique (atomique)
CREATE OR REPLACE FUNCTION public.consume_super_admin_backup_code(
  p_email TEXT,
  p_code_hash TEXT,
  p_server_proof TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_proof_hash TEXT := encode(sha256(convert_to(coalesce(p_server_proof, ''), 'UTF8')), 'hex');
  v_row public.super_admin%ROWTYPE;
  v_updated_codes TEXT[];
  v_remaining INTEGER := 0;
BEGIN
  IF v_email = '' OR coalesce(p_code_hash, '') = '' THEN
    RETURN jsonb_build_object('valid', false, 'remaining_count', 0);
  END IF;

  SELECT *
  INTO v_row
  FROM public.super_admin
  WHERE email = v_email
  FOR UPDATE;

  IF NOT FOUND OR v_row.two_factor_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('valid', false, 'remaining_count', 0);
  END IF;

  IF v_role <> 'service_role' AND v_row.server_key_hash IS NOT NULL AND v_row.server_key_hash <> v_proof_hash THEN
    RAISE EXCEPTION 'Accès non autorisé';
  END IF;

  IF p_code_hash = ANY(COALESCE(v_row.two_factor_backup_codes, ARRAY[]::TEXT[])) THEN
    v_updated_codes := array_remove(v_row.two_factor_backup_codes, p_code_hash);
    UPDATE public.super_admin
    SET two_factor_backup_codes = COALESCE(v_updated_codes, ARRAY[]::TEXT[]),
        updated_at = NOW()
    WHERE email = v_email;

    v_remaining := COALESCE(array_length(v_updated_codes, 1), 0);
    RETURN jsonb_build_object('valid', true, 'remaining_count', v_remaining);
  END IF;

  RETURN jsonb_build_object(
    'valid', false,
    'remaining_count', COALESCE(array_length(v_row.two_factor_backup_codes, 1), 0)
  );
END;
$$;

-- Désactive la 2FA et supprime secret + codes de secours
CREATE OR REPLACE FUNCTION public.disable_super_admin_2fa(
  p_email TEXT,
  p_server_proof TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_proof_hash TEXT := encode(sha256(convert_to(coalesce(p_server_proof, ''), 'UTF8')), 'hex');
  v_row public.super_admin%ROWTYPE;
BEGIN
  IF v_email = '' THEN
    RAISE EXCEPTION 'Email requis';
  END IF;

  SELECT *
  INTO v_row
  FROM public.super_admin
  WHERE email = v_email
  LIMIT 1;

  IF FOUND THEN
    IF v_role <> 'service_role' AND v_row.server_key_hash IS NOT NULL AND v_row.server_key_hash <> v_proof_hash THEN
      RAISE EXCEPTION 'Accès non autorisé';
    END IF;

    UPDATE public.super_admin
    SET two_factor_enabled = false,
        two_factor_secret = NULL,
        two_factor_pending_secret = NULL,
        two_factor_backup_codes = ARRAY[]::TEXT[],
        updated_at = NOW()
    WHERE email = v_email;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.get_super_admin_2fa_status(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_super_admin_2fa_record(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.upsert_super_admin_2fa_pending(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_super_admin_2fa(TEXT, TEXT, TEXT[], TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_super_admin_backup_code(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.disable_super_admin_2fa(TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_super_admin_2fa_status(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_super_admin_2fa_record(TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_super_admin_2fa_pending(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_super_admin_2fa(TEXT, TEXT, TEXT[], TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consume_super_admin_backup_code(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.disable_super_admin_2fa(TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
