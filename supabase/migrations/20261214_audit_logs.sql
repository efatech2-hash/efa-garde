-- ==============================================================================
-- EFA GARDE - TABLE IMMUTABLE AUDIT_LOGS + FONCTIONS RPC SÉCURISÉES
-- Priorité 1 Sécurité :
--   - Colonnes : id, actor_id, actor_role, actor_email, action, target_id,
--     target_type, old_value (jsonb), new_value (jsonb), ip_address, created_at
--   - Immutabilité totale : trigger BEFORE UPDATE OR DELETE + REVOKE UPDATE/DELETE
--   - Accès lecture réservé exclusivement au Super Admin (via service_role / RPC vérifié)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id TEXT,
  actor_role TEXT NOT NULL DEFAULT 'system',
  actor_email TEXT,
  action TEXT NOT NULL,
  target_id TEXT,
  target_type TEXT,
  old_value JSONB,
  new_value JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action
  ON public.audit_logs (action);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_email
  ON public.audit_logs (actor_email);

CREATE INDEX IF NOT EXISTS idx_audit_logs_target_id
  ON public.audit_logs (target_id);

-- Immutabilité absolue : personne (pas même Super Admin ni service_role) ne peut modifier ou supprimer une ligne
CREATE OR REPLACE FUNCTION public.prevent_audit_logs_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs est strictement immuable : UPDATE et DELETE sont interdits';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_logs_mutation();

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Révoquer UPDATE, DELETE, TRUNCATE pour tous les rôles (même service_role applicatif)
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_logs FROM service_role;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO service_role;

DROP POLICY IF EXISTS "audit_logs_service_role_select" ON public.audit_logs;
CREATE POLICY "audit_logs_service_role_select"
  ON public.audit_logs
  FOR SELECT
  TO service_role
  USING (true);

DROP POLICY IF EXISTS "audit_logs_service_role_insert" ON public.audit_logs;
CREATE POLICY "audit_logs_service_role_insert"
  ON public.audit_logs
  FOR INSERT
  TO service_role
  WITH CHECK (true);

-- Fonction utilitaire interne pour vérifier la preuve serveur (même mécanisme que 2FA)
CREATE OR REPLACE FUNCTION public._verify_super_admin_proof(
  p_server_proof TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_proof_hash TEXT;
BEGIN
  IF v_role = 'service_role' THEN
    RETURN true;
  END IF;

  IF COALESCE(trim(p_server_proof), '') = '' THEN
    RETURN false;
  END IF;

  v_proof_hash := encode(sha256(convert_to(p_server_proof, 'UTF8')), 'hex');

  IF EXISTS (
    SELECT 1
    FROM public.super_admin
    WHERE server_key_hash IS NOT NULL
      AND server_key_hash = v_proof_hash
  ) THEN
    RETURN true;
  END IF;

  -- Si la table super_admin n'a pas encore de server_key_hash initialisé, on refuse toute élévation anonyme non prouvée
  RETURN false;
END;
$$;

-- RPC d'enregistrement append-only dans audit_logs
-- Les actions sensibles admin exigent service_role ou p_server_proof valide ;
-- l'action MASS_ASSIGNMENT_ATTEMPT peut être journalisée côté client/API si tentative d'abus détectée.
CREATE OR REPLACE FUNCTION public.log_audit_event(
  p_actor_id TEXT DEFAULT NULL,
  p_actor_role TEXT DEFAULT 'system',
  p_actor_email TEXT DEFAULT NULL,
  p_action TEXT DEFAULT 'UPDATE_PHARMACY',
  p_target_id TEXT DEFAULT NULL,
  p_target_type TEXT DEFAULT NULL,
  p_old_value JSONB DEFAULT NULL,
  p_new_value JSONB DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL,
  p_server_proof TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_action TEXT := upper(trim(coalesce(p_action, '')));
  v_is_admin_action BOOLEAN;
  v_id UUID;
BEGIN
  IF v_action = '' THEN
    RAISE EXCEPTION 'Action audit requise';
  END IF;

  v_is_admin_action := v_action IN (
    'LOGIN',
    'LOGIN_FAILED',
    'VALIDATE_PHARMACY',
    'REJECT_PHARMACY',
    'CHANGE_PLAN',
    'DELETE_PHARMACY',
    'TOGGLE_2FA'
  );

  IF v_is_admin_action AND v_role <> 'service_role' THEN
    IF NOT public._verify_super_admin_proof(p_server_proof) THEN
      RAISE EXCEPTION 'Accès non autorisé pour journaliser cette action administrative';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    actor_role,
    actor_email,
    action,
    target_id,
    target_type,
    old_value,
    new_value,
    ip_address,
    created_at
  )
  VALUES (
    NULLIF(trim(coalesce(p_actor_id, '')), ''),
    COALESCE(NULLIF(trim(coalesce(p_actor_role, '')), ''), 'system'),
    NULLIF(lower(trim(coalesce(p_actor_email, ''))), ''),
    v_action,
    NULLIF(trim(coalesce(p_target_id, '')), ''),
    NULLIF(trim(coalesce(p_target_type, '')), ''),
    p_old_value,
    p_new_value,
    NULLIF(trim(coalesce(p_ip_address, '')), ''),
    NOW()
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- RPC lecture seule des logs pour Super Admin uniquement
CREATE OR REPLACE FUNCTION public.list_audit_logs(
  p_server_proof TEXT DEFAULT NULL,
  p_action TEXT DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL,
  p_search TEXT DEFAULT NULL,
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL,
  p_limit INTEGER DEFAULT 200
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 200), 500));
  v_action TEXT := NULLIF(upper(trim(coalesce(p_action, ''))), '');
  v_email TEXT := NULLIF(lower(trim(coalesce(p_actor_email, ''))), '');
  v_search TEXT := NULLIF(lower(trim(coalesce(p_search, ''))), '');
  v_rows JSONB;
BEGIN
  IF v_role <> 'service_role' AND NOT public._verify_super_admin_proof(p_server_proof) THEN
    RAISE EXCEPTION 'Accès refusé : lecture des logs réservée au Super Admin';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      id,
      actor_id,
      actor_role,
      actor_email,
      action,
      target_id,
      target_type,
      old_value,
      new_value,
      ip_address,
      created_at
    FROM public.audit_logs
    WHERE (v_action IS NULL OR upper(action) = v_action)
      AND (v_email IS NULL OR lower(coalesce(actor_email, '')) LIKE '%' || v_email || '%')
      AND (p_from IS NULL OR created_at >= p_from)
      AND (p_to IS NULL OR created_at <= p_to)
      AND (
        v_search IS NULL
        OR lower(coalesce(action, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(actor_email, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(actor_role, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(target_id, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(target_type, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(ip_address, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(old_value::text, '')) LIKE '%' || v_search || '%'
        OR lower(coalesce(new_value::text, '')) LIKE '%' || v_search || '%'
      )
    ORDER BY created_at DESC
    LIMIT v_limit
  ) t;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public._verify_super_admin_proof(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_audit_logs(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_audit_logs(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
