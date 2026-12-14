-- ==============================================================================
-- EFA GARDE - RATE LIMIT + ANTI BRUTE-FORCE LOGIN SUPER ADMIN
-- - Table : public.super_admin_login_attempts
-- - Règle : 3 tentatives échouées max (email OU ip_address) -> blocage 5 min
-- - Déblocage d'urgence SQL :
--   DELETE FROM public.super_admin_login_attempts WHERE email = 'votre_email';
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.super_admin_login_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT,
  ip_address TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_super_admin_login_attempts_email
  ON public.super_admin_login_attempts (email);

CREATE INDEX IF NOT EXISTS idx_super_admin_login_attempts_ip
  ON public.super_admin_login_attempts (ip_address);

CREATE INDEX IF NOT EXISTS idx_super_admin_login_attempts_locked_until
  ON public.super_admin_login_attempts (locked_until);

CREATE UNIQUE INDEX IF NOT EXISTS uq_super_admin_login_attempts_email_ip
  ON public.super_admin_login_attempts (email, ip_address);

ALTER TABLE public.super_admin_login_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "super_admin_login_attempts_service_role_only"
  ON public.super_admin_login_attempts;
CREATE POLICY "super_admin_login_attempts_service_role_only"
  ON public.super_admin_login_attempts
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Vérifie si un email OU une IP est actuellement bloqué (locked_until > NOW())
CREATE OR REPLACE FUNCTION public.check_super_admin_lockout(
  p_email TEXT,
  p_ip TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_ip TEXT := trim(coalesce(p_ip, ''));
  v_locked_until TIMESTAMPTZ;
  v_seconds INTEGER := 0;
  v_minutes INTEGER := 0;
BEGIN
  SELECT MAX(locked_until)
  INTO v_locked_until
  FROM public.super_admin_login_attempts
  WHERE locked_until > NOW()
    AND (
      (v_email <> '' AND email = v_email)
      OR (v_ip <> '' AND v_ip <> 'unknown' AND ip_address = v_ip)
    );

  IF v_locked_until IS NOT NULL AND v_locked_until > NOW() THEN
    v_seconds := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_locked_until - NOW())))::INTEGER);
    v_minutes := GREATEST(1, CEIL(v_seconds / 60.0)::INTEGER);
    RETURN jsonb_build_object(
      'locked', true,
      'remaining_minutes', v_minutes,
      'retry_after_seconds', v_seconds,
      'locked_until', v_locked_until
    );
  END IF;

  RETURN jsonb_build_object(
    'locked', false,
    'remaining_minutes', 0,
    'retry_after_seconds', 0,
    'locked_until', NULL
  );
END;
$$;

-- Enregistre une tentative échouée (par email + IP) et verrouille 5 minutes au bout de 3 échecs
CREATE OR REPLACE FUNCTION public.record_super_admin_failed_attempt(
  p_email TEXT,
  p_ip TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_ip TEXT := COALESCE(NULLIF(trim(coalesce(p_ip, '')), ''), 'unknown');
  v_locked_until TIMESTAMPTZ;
  v_seconds INTEGER := 0;
  v_minutes INTEGER := 0;
  v_email_attempts INTEGER := 0;
  v_ip_attempts INTEGER := 0;
  v_new_total INTEGER := 0;
  v_lock_end TIMESTAMPTZ;
BEGIN
  -- 1. Si déjà bloqué, renvoyer immédiatement le verrou existant
  SELECT MAX(locked_until)
  INTO v_locked_until
  FROM public.super_admin_login_attempts
  WHERE locked_until > NOW()
    AND (
      (v_email <> '' AND email = v_email)
      OR (v_ip <> '' AND v_ip <> 'unknown' AND ip_address = v_ip)
    );

  IF v_locked_until IS NOT NULL AND v_locked_until > NOW() THEN
    v_seconds := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_locked_until - NOW())))::INTEGER);
    v_minutes := GREATEST(1, CEIL(v_seconds / 60.0)::INTEGER);
    RETURN jsonb_build_object(
      'locked', true,
      'attempts', 0,
      'remaining_attempts', 0,
      'remaining_minutes', v_minutes,
      'retry_after_seconds', v_seconds,
      'locked_until', v_locked_until
    );
  END IF;

  -- 2. Nettoyer les anciens verrous expirés pour cet email ou cette IP
  UPDATE public.super_admin_login_attempts
  SET locked_until = NULL
  WHERE locked_until IS NOT NULL
    AND locked_until <= NOW()
    AND (
      (v_email <> '' AND email = v_email)
      OR (v_ip <> '' AND v_ip <> 'unknown' AND ip_address = v_ip)
    );

  -- 3. Calculer le nombre total d'échecs actifs pour cet email ET cette IP
  IF v_email <> '' THEN
    SELECT COALESCE(SUM(attempts), 0)::INTEGER
    INTO v_email_attempts
    FROM public.super_admin_login_attempts
    WHERE email = v_email;
  END IF;

  IF v_ip <> '' AND v_ip <> 'unknown' THEN
    SELECT COALESCE(SUM(attempts), 0)::INTEGER
    INTO v_ip_attempts
    FROM public.super_admin_login_attempts
    WHERE ip_address = v_ip;
  END IF;

  v_new_total := GREATEST(v_email_attempts, v_ip_attempts) + 1;

  -- 4. Créer/mettre à jour la ligne (email, ip_address)
  INSERT INTO public.super_admin_login_attempts (
    email,
    ip_address,
    attempts,
    last_attempt_at,
    locked_until,
    created_at
  )
  VALUES (v_email, v_ip, 0, NOW(), NULL, NOW())
  ON CONFLICT (email, ip_address) DO NOTHING;

  IF v_new_total >= 3 THEN
    v_lock_end := NOW() + INTERVAL '5 minutes';

    -- Réinitialiser attempts à 0 sur toutes les lignes associées puis poser locked_until sur (email, ip)
    UPDATE public.super_admin_login_attempts
    SET attempts = 0
    WHERE (v_email <> '' AND email = v_email)
       OR (v_ip <> '' AND v_ip <> 'unknown' AND ip_address = v_ip);

    UPDATE public.super_admin_login_attempts
    SET attempts = 0,
        last_attempt_at = NOW(),
        locked_until = v_lock_end
    WHERE email = v_email
      AND ip_address = v_ip;

    RETURN jsonb_build_object(
      'locked', true,
      'attempts', 0,
      'remaining_attempts', 0,
      'remaining_minutes', 5,
      'retry_after_seconds', 300,
      'locked_until', v_lock_end
    );
  ELSE
    UPDATE public.super_admin_login_attempts
    SET attempts = attempts + 1,
        last_attempt_at = NOW(),
        locked_until = NULL
    WHERE email = v_email
      AND ip_address = v_ip;

    RETURN jsonb_build_object(
      'locked', false,
      'attempts', v_new_total,
      'remaining_attempts', GREATEST(0, 3 - v_new_total),
      'remaining_minutes', 0,
      'retry_after_seconds', 0,
      'locked_until', NULL
    );
  END IF;
END;
$$;

-- Remet attempts = 0 et locked_until = NULL après connexion Super Admin réussie
CREATE OR REPLACE FUNCTION public.reset_super_admin_attempts(
  p_email TEXT,
  p_ip TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_ip TEXT := trim(coalesce(p_ip, ''));
BEGIN
  UPDATE public.super_admin_login_attempts
  SET attempts = 0,
      locked_until = NULL
  WHERE (v_email <> '' AND email = v_email)
     OR (v_ip <> '' AND v_ip <> 'unknown' AND ip_address = v_ip);
END;
$$;

REVOKE ALL ON FUNCTION public.check_super_admin_lockout(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_super_admin_failed_attempt(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_super_admin_attempts(TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.check_super_admin_lockout(TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_super_admin_failed_attempt(TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reset_super_admin_attempts(TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
