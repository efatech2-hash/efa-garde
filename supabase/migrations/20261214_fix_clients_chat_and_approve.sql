-- ==============================================================================
-- EFA GARDE - CORRECTIF URGENT PRIORITÉ 1 (3 BUGS) :
--   1. Inscription client + audit log (clients / utilisateurs / log_audit_event)
--   2. Tchat client <-> pharmacie (correction COALESCE/NULLIF sur colonnes UUID)
--   3. Validation pharmacie Super Admin (status + validated_at + admin_approve_pharmacy)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. COLONNES STATUS & VALIDATED_AT SUR PUBLIC.PHARMACIES + BACKFILL SÛR
-- ------------------------------------------------------------------------------
ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ;

UPDATE public.pharmacies
SET
  status = CASE
    WHEN COALESCE(is_pending, false) = true THEN 'pending'
    WHEN COALESCE(is_active, false) = true THEN 'approved'
    ELSE COALESCE(NULLIF(status, ''), 'pending')
  END,
  validated_at = CASE
    WHEN COALESCE(is_pending, false) = false AND COALESCE(is_active, false) = true
      THEN COALESCE(validated_at, updated_at, created_at, NOW())
    ELSE validated_at
  END
WHERE status IS NULL
   OR (COALESCE(is_pending, false) = false AND COALESCE(is_active, false) = true AND status = 'pending');

-- ------------------------------------------------------------------------------
-- 2. CORRECTION RLS CLIENTS / UTILISATEURS / AUDIT LOG POUR INSCRIPTION CLIENT
-- ------------------------------------------------------------------------------
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Clients read policy" ON public.clients;
DROP POLICY IF EXISTS "Clients insert policy" ON public.clients;
DROP POLICY IF EXISTS "Clients update policy" ON public.clients;
DROP POLICY IF EXISTS "Clients all policy" ON public.clients;
DROP POLICY IF EXISTS "Clients full access policy" ON public.clients;
DROP POLICY IF EXISTS "clients_select_policy" ON public.clients;
DROP POLICY IF EXISTS "clients_insert_policy" ON public.clients;
DROP POLICY IF EXISTS "clients_update_policy" ON public.clients;

CREATE POLICY "clients_select_policy" ON public.clients
  FOR SELECT TO anon, authenticated, service_role
  USING (true);

CREATE POLICY "clients_insert_policy" ON public.clients
  FOR INSERT TO anon, authenticated, service_role
  WITH CHECK (length(trim(COALESCE(nom, ''))) >= 1);

CREATE POLICY "clients_update_policy" ON public.clients
  FOR UPDATE TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON TABLE public.clients TO anon, authenticated, service_role;

DO $$
BEGIN
  IF to_regclass('public.utilisateurs') IS NOT NULL THEN
    ALTER TABLE public.utilisateurs ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Utilisateurs access policy" ON public.utilisateurs;
    DROP POLICY IF EXISTS "Utilisateurs all policy" ON public.utilisateurs;
    DROP POLICY IF EXISTS "utilisateurs_rw_policy" ON public.utilisateurs;
    CREATE POLICY "utilisateurs_rw_policy" ON public.utilisateurs
      FOR ALL TO anon, authenticated, service_role
      USING (true) WITH CHECK (true);
    GRANT SELECT, INSERT, UPDATE ON TABLE public.utilisateurs TO anon, authenticated, service_role;
  END IF;

  IF to_regclass('public.users') IS NOT NULL THEN
    ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "users_rw_policy" ON public.users;
    CREATE POLICY "users_rw_policy" ON public.users
      FOR ALL TO anon, authenticated, service_role
      USING (true) WITH CHECK (true);
    GRANT SELECT, INSERT, UPDATE ON TABLE public.users TO anon, authenticated, service_role;
  END IF;

  IF to_regclass('public.pharmacies_pending') IS NOT NULL THEN
    ALTER TABLE public.pharmacies_pending ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "pharmacies_pending_rw_policy" ON public.pharmacies_pending;
    CREATE POLICY "pharmacies_pending_rw_policy" ON public.pharmacies_pending
      FOR ALL TO anon, authenticated, service_role
      USING (true) WITH CHECK (true);
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pharmacies_pending TO anon, authenticated, service_role;
  END IF;

  IF to_regclass('public.conversations') IS NOT NULL THEN
    ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Conversations access policy" ON public.conversations;
    DROP POLICY IF EXISTS "conversations_rw_policy" ON public.conversations;
    CREATE POLICY "conversations_rw_policy" ON public.conversations
      FOR ALL TO anon, authenticated, service_role
      USING (true) WITH CHECK (true);
    GRANT SELECT, INSERT, UPDATE ON TABLE public.conversations TO anon, authenticated, service_role;
  END IF;
END $$;

-- Autoriser CLIENT_REGISTER et CLIENT_LOGIN dans log_audit_event (en plus de MASS_ASSIGNMENT_ATTEMPT)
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

-- ------------------------------------------------------------------------------
-- 3. CORRECTION TRIGGER CHAT (CAST ::text AVANT COALESCE/NULLIF SUR COLONNES UUID)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_chat_rules_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv public.conversations%ROWTYPE;
  v_pharma_id TEXT;
  v_pharma public.pharmacies%ROWTYPE;
  v_sender TEXT := lower(COALESCE(NULLIF(NEW.sender::text, ''), NULLIF(NEW.sender_type::text, ''), 'client'));
  v_sender_id TEXT := COALESCE(NULLIF(NEW.sender_id::text, ''), '');
  v_is_admin_support BOOLEAN;
  v_sub_status TEXT;
  v_plan TEXT;
  v_end TIMESTAMPTZ;
  v_has_paid_active BOOLEAN := false;
BEGIN
  -- Les messages système ou Super Admin support sont toujours autorisés
  v_is_admin_support := v_sender IN ('admin', 'system', 'super_admin');
  IF v_is_admin_support THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_conv
  FROM public.conversations
  WHERE id::text = NEW.conversation_id::text
  LIMIT 1;

  IF FOUND THEN
    IF COALESCE(v_conv.is_blocked, false) = true THEN
      RAISE EXCEPTION 'Conversation bloquée : envoi de message impossible';
    END IF;

    -- Autoriser le canal Support Super Admin <-> Pharmacie (cast ::text sûr pour colonnes UUID)
    IF COALESCE(NULLIF(v_conv.admin_id::text, ''), '') <> ''
       OR COALESCE(NULLIF(v_conv.client_id::text, ''), '') = '00000000-0000-4000-8000-000000000001' THEN
      RETURN NEW;
    END IF;

    v_pharma_id := COALESCE(
      NULLIF(v_conv.pharmacie_id::text, ''),
      NULLIF(v_conv.pharmacy_id::text, ''),
      NULLIF(v_conv.pharmacy_user_id::text, '')
    );

    -- Anti auto-messagerie : un compte pharmacie ne peut pas s'écrire à lui-même en tant que client
    IF v_sender = 'client' AND v_sender_id <> '' AND v_pharma_id IS NOT NULL AND v_sender_id = v_pharma_id THEN
      RAISE EXCEPTION 'Auto-messagerie interdite : une pharmacie ne peut pas s''écrire à elle-même';
    END IF;

    IF v_pharma_id IS NOT NULL THEN
      SELECT * INTO v_pharma
      FROM public.pharmacies
      WHERE id::text = v_pharma_id
      LIMIT 1;

      IF FOUND THEN
        v_sub_status := upper(COALESCE(v_pharma.subscription_status, ''));
        v_plan := lower(COALESCE(v_pharma.plan, ''));
        v_end := COALESCE(v_pharma.subscription_end_at, v_pharma.subscription_end);

        v_has_paid_active := (
          v_sub_status IN ('STAR_MENSUEL', 'STAR_ANNUEL', 'POPULAIRE_MENSUEL', 'POPULAIRE_ANNUEL', 'STANDARD', 'PREMIUM', 'ANNUEL_90K', 'ACTIVE')
          OR v_plan IN ('populaire_mensuel', 'populaire_annuel', 'star_mensuel', 'star_annuel', 'annuel_90k', 'standard', 'premium')
          OR COALESCE(v_pharma.is_premium, false) = true
          OR COALESCE(v_pharma.etoile_doree, false) = true
        ) AND v_sub_status <> 'AFFICHAGE_SIMPLE'
          AND (v_end IS NULL OR v_end > NOW());

        -- RÈGLE OFFICIELLE : Tchat autorisé UNIQUEMENT si abonnement payant actif ET is_garde = true
        IF v_sender = 'client' AND (NOT v_has_paid_active OR COALESCE(v_pharma.is_garde, false) IS NOT TRUE) THEN
          RAISE EXCEPTION 'Tchat indisponible : la pharmacie doit être de garde avec un abonnement actif';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_messages_chat_rules ON public.messages;
CREATE TRIGGER trg_messages_chat_rules
  BEFORE INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_chat_rules_on_insert();

-- ------------------------------------------------------------------------------
-- 4. CORRECTION MASS ASSIGNMENT + VALIDATION SUPER ADMIN (STATUS + VALIDATED_AT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_pharmacy_mass_assignment_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_admin_bypass TEXT := COALESCE(current_setting('app.super_admin_bypass', true), 'false');
  v_old JSONB;
  v_new JSONB;
  v_protected_cols TEXT[] := ARRAY[
    'status',
    'validated_at',
    'subscription_status',
    'subscription_plan',
    'subscription_start_at',
    'subscription_end_at',
    'subscription_end',
    'subscription_end_date',
    'subscription_days_left',
    'is_premium',
    'etoile_doree',
    'is_always_visible',
    'is_active',
    'is_pending',
    'is_verified',
    'is_registered',
    'plan',
    'prix',
    'badge',
    'position',
    'role',
    'is_admin'
  ];
  v_col TEXT;
  v_changed_protected TEXT[] := ARRAY[]::TEXT[];
  v_req_status TEXT;
  v_req_approval_status TEXT;
BEGIN
  -- Le serveur (service_role) ou un RPC Super Admin authentifié peut modifier
  IF v_role = 'service_role' OR v_admin_bypass = 'true' THEN
    RETURN NEW;
  END IF;

  v_new := to_jsonb(NEW);

  IF TG_OP = 'INSERT' THEN
    v_req_status := upper(COALESCE(v_new->>'subscription_status', 'AFFICHAGE_SIMPLE'));
    v_req_approval_status := lower(COALESCE(v_new->>'status', 'pending'));

    IF v_req_status IN ('ACTIVE', 'STAR_MENSUEL', 'STAR_ANNUEL', 'POPULAIRE_MENSUEL', 'POPULAIRE_ANNUEL', 'STANDARD', 'PREMIUM', 'ANNUEL_90K')
       OR v_req_approval_status IN ('approved', 'published', 'validated', 'active')
       OR COALESCE((v_new->>'is_premium')::BOOLEAN, false) = true
       OR COALESCE((v_new->>'etoile_doree')::BOOLEAN, false) = true
       OR COALESCE((v_new->>'is_always_visible')::BOOLEAN, false) = true
       OR COALESCE((v_new->>'is_active')::BOOLEAN, false) = true
       OR COALESCE((v_new->>'is_verified')::BOOLEAN, false) = true
    THEN
      INSERT INTO public.audit_logs (
        actor_id,
        actor_role,
        actor_email,
        action,
        target_id,
        target_type,
        old_value,
        new_value
      ) VALUES (
        NULLIF(v_new->>'id', ''),
        COALESCE(NULLIF(v_role, ''), 'anon'),
        NULLIF(lower(v_new->>'email_pro'), ''),
        'MASS_ASSIGNMENT_ATTEMPT',
        NULLIF(v_new->>'id', ''),
        'pharmacy_insert',
        NULL,
        jsonb_build_object(
          'attempted_status', v_new->>'status',
          'attempted_subscription_status', v_new->>'subscription_status',
          'attempted_plan', v_new->>'plan',
          'attempted_is_active', v_new->>'is_active',
          'attempted_is_premium', v_new->>'is_premium',
          'attempted_etoile_doree', v_new->>'etoile_doree'
        )
      );
      RAISE EXCEPTION 'MASS_ASSIGNMENT_FORBIDDEN: Champs privilégiés interdits lors de la création';
    END IF;

    -- Forcer les valeurs initiales sûres à l'inscription non-admin
    NEW.status := 'pending';
    NEW.validated_at := NULL;
    NEW.is_active := false;
    NEW.is_pending := true;
    NEW.is_verified := false;
    NEW.is_premium := false;
    NEW.etoile_doree := false;
    NEW.is_always_visible := false;
    NEW.subscription_status := 'AFFICHAGE_SIMPLE';
    NEW.subscription_plan := 'basic';
    NEW.plan := 'register';
    NEW.subscription_end_at := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);

    FOREACH v_col IN ARRAY v_protected_cols LOOP
      IF (v_old ? v_col) OR (v_new ? v_col) THEN
        IF (v_old->>v_col) IS DISTINCT FROM (v_new->>v_col) THEN
          v_changed_protected := array_append(v_changed_protected, v_col);
        END IF;
      END IF;
    END LOOP;

    IF COALESCE(array_length(v_changed_protected, 1), 0) > 0 THEN
      INSERT INTO public.audit_logs (
        actor_id,
        actor_role,
        actor_email,
        action,
        target_id,
        target_type,
        old_value,
        new_value
      ) VALUES (
        OLD.id::text,
        COALESCE(NULLIF(v_role, ''), 'pharmacie'),
        NULLIF(lower(OLD.email_pro), ''),
        'MASS_ASSIGNMENT_ATTEMPT',
        OLD.id::text,
        'pharmacy_update',
        jsonb_build_object(
          'fields', to_jsonb(v_changed_protected),
          'status', v_old->>'status',
          'subscription_status', OLD.subscription_status,
          'plan', OLD.plan,
          'is_active', OLD.is_active,
          'is_premium', OLD.is_premium
        ),
        jsonb_build_object(
          'fields', to_jsonb(v_changed_protected),
          'status', v_new->>'status',
          'subscription_status', v_new->>'subscription_status',
          'plan', v_new->>'plan',
          'is_active', v_new->>'is_active',
          'is_premium', v_new->>'is_premium'
        )
      );
      RAISE EXCEPTION 'MASS_ASSIGNMENT_FORBIDDEN: Modification directe des champs d''abonnement ou statut interdite (%)', array_to_string(v_changed_protected, ', ');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pharmacies_mass_assignment_guard ON public.pharmacies;
CREATE TRIGGER trg_pharmacies_mass_assignment_guard
  BEFORE INSERT OR UPDATE ON public.pharmacies
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_pharmacy_mass_assignment_guard();

-- Mise à jour RPC admin_mutate_pharmacy : correction id::text = p_pharmacy_id + support status & validated_at
CREATE OR REPLACE FUNCTION public.admin_mutate_pharmacy(
  p_pharmacy_id TEXT,
  p_patch JSONB,
  p_audit_action TEXT DEFAULT 'UPDATE_PHARMACY',
  p_actor_email TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL,
  p_server_proof TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_existing public.pharmacies%ROWTYPE;
  v_updated public.pharmacies%ROWTYPE;
  v_old_snap JSONB;
  v_new_snap JSONB;
  v_action TEXT := COALESCE(NULLIF(upper(trim(coalesce(p_audit_action, ''))), ''), 'UPDATE_PHARMACY');
BEGIN
  IF v_role <> 'service_role' AND NOT public._verify_super_admin_proof(p_server_proof) THEN
    RAISE EXCEPTION 'Accès refusé : Super Admin requis';
  END IF;

  SELECT * INTO v_existing
  FROM public.pharmacies
  WHERE id::text = p_pharmacy_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_old_snap := jsonb_strip_nulls(jsonb_build_object(
    'nom', v_existing.nom,
    'status', v_existing.status,
    'validated_at', v_existing.validated_at,
    'is_active', v_existing.is_active,
    'is_pending', v_existing.is_pending,
    'is_verified', v_existing.is_verified,
    'subscription_status', v_existing.subscription_status,
    'subscription_plan', v_existing.subscription_plan,
    'subscription_end_at', v_existing.subscription_end_at,
    'plan', v_existing.plan,
    'prix', v_existing.prix,
    'is_premium', v_existing.is_premium,
    'etoile_doree', v_existing.etoile_doree,
    'is_always_visible', v_existing.is_always_visible
  ));

  PERFORM set_config('app.super_admin_bypass', 'true', true);

  IF v_action = 'VALIDATE_PHARMACY' THEN
    -- Allowlist stricte pour validation Super Admin : status + validated_at (+ flags d'activation dérivés)
    UPDATE public.pharmacies
    SET
      status = CASE
        WHEN p_patch ? 'status' AND lower(COALESCE(p_patch->>'status', '')) IN ('approved', 'published', 'pending', 'rejected')
          THEN lower(p_patch->>'status')
        ELSE 'approved'
      END,
      validated_at = CASE
        WHEN p_patch ? 'validated_at' AND NULLIF(p_patch->>'validated_at', '') IS NOT NULL
          THEN (p_patch->>'validated_at')::TIMESTAMPTZ
        ELSE NOW()
      END,
      is_active = true,
      is_pending = false,
      is_verified = true,
      is_registered = true,
      subscription_status = COALESCE(NULLIF(subscription_status, ''), 'AFFICHAGE_SIMPLE'),
      updated_at = NOW()
    WHERE id::text = p_pharmacy_id
    RETURNING * INTO v_updated;
  ELSE
    UPDATE public.pharmacies
    SET
      nom = COALESCE(NULLIF(p_patch->>'nom', ''), nom),
      quartier = CASE WHEN p_patch ? 'quartier' THEN p_patch->>'quartier' ELSE quartier END,
      adresse = CASE WHEN p_patch ? 'adresse' THEN p_patch->>'adresse' ELSE adresse END,
      tel = CASE WHEN p_patch ? 'tel' THEN p_patch->>'tel' ELSE tel END,
      phone = CASE WHEN p_patch ? 'phone' THEN p_patch->>'phone' ELSE phone END,
      horaires = CASE WHEN p_patch ? 'horaires' THEN p_patch->>'horaires' ELSE horaires END,
      titulaire = CASE WHEN p_patch ? 'titulaire' THEN p_patch->>'titulaire' ELSE titulaire END,
      ifu = CASE WHEN p_patch ? 'ifu' THEN p_patch->>'ifu' ELSE ifu END,
      numero_ordre = CASE WHEN p_patch ? 'numero_ordre' THEN p_patch->>'numero_ordre' ELSE numero_ordre END,
      email_pro = CASE WHEN p_patch ? 'email_pro' THEN p_patch->>'email_pro' ELSE email_pro END,
      photo_url = CASE WHEN p_patch ? 'photo_url' THEN p_patch->>'photo_url' ELSE photo_url END,
      lat = CASE WHEN p_patch ? 'lat' AND NULLIF(p_patch->>'lat', '') IS NOT NULL THEN (p_patch->>'lat')::DOUBLE PRECISION ELSE lat END,
      lng = CASE WHEN p_patch ? 'lng' AND NULLIF(p_patch->>'lng', '') IS NOT NULL THEN (p_patch->>'lng')::DOUBLE PRECISION ELSE lng END,
      status = CASE WHEN p_patch ? 'status' THEN p_patch->>'status' ELSE status END,
      validated_at = CASE WHEN p_patch ? 'validated_at' THEN (NULLIF(p_patch->>'validated_at', ''))::TIMESTAMPTZ ELSE validated_at END,
      is_active = CASE WHEN p_patch ? 'is_active' THEN COALESCE((p_patch->>'is_active')::BOOLEAN, is_active) ELSE is_active END,
      is_pending = CASE WHEN p_patch ? 'is_pending' THEN COALESCE((p_patch->>'is_pending')::BOOLEAN, is_pending) ELSE is_pending END,
      is_verified = CASE WHEN p_patch ? 'is_verified' THEN COALESCE((p_patch->>'is_verified')::BOOLEAN, is_verified) ELSE is_verified END,
      is_registered = CASE WHEN p_patch ? 'is_registered' THEN COALESCE((p_patch->>'is_registered')::BOOLEAN, is_registered) ELSE is_registered END,
      is_garde = CASE WHEN p_patch ? 'is_garde' THEN COALESCE((p_patch->>'is_garde')::BOOLEAN, is_garde) ELSE is_garde END,
      is_premium = CASE WHEN p_patch ? 'is_premium' THEN COALESCE((p_patch->>'is_premium')::BOOLEAN, is_premium) ELSE is_premium END,
      etoile_doree = CASE WHEN p_patch ? 'etoile_doree' THEN COALESCE((p_patch->>'etoile_doree')::BOOLEAN, etoile_doree) ELSE etoile_doree END,
      is_always_visible = CASE WHEN p_patch ? 'is_always_visible' THEN COALESCE((p_patch->>'is_always_visible')::BOOLEAN, is_always_visible) ELSE is_always_visible END,
      subscription_status = CASE WHEN p_patch ? 'subscription_status' THEN p_patch->>'subscription_status' ELSE subscription_status END,
      subscription_plan = CASE WHEN p_patch ? 'subscription_plan' THEN p_patch->>'subscription_plan' ELSE subscription_plan END,
      subscription_start_at = CASE WHEN p_patch ? 'subscription_start_at' THEN (NULLIF(p_patch->>'subscription_start_at', ''))::TIMESTAMPTZ ELSE subscription_start_at END,
      subscription_end_at = CASE WHEN p_patch ? 'subscription_end_at' THEN (NULLIF(p_patch->>'subscription_end_at', ''))::TIMESTAMPTZ ELSE subscription_end_at END,
      subscription_end = CASE WHEN p_patch ? 'subscription_end' THEN (NULLIF(p_patch->>'subscription_end', ''))::TIMESTAMPTZ ELSE subscription_end END,
      subscription_days_left = CASE WHEN p_patch ? 'subscription_days_left' AND NULLIF(p_patch->>'subscription_days_left', '') IS NOT NULL THEN (p_patch->>'subscription_days_left')::INTEGER ELSE subscription_days_left END,
      plan = CASE WHEN p_patch ? 'plan' THEN p_patch->>'plan' ELSE plan END,
      prix = CASE WHEN p_patch ? 'prix' AND NULLIF(p_patch->>'prix', '') IS NOT NULL THEN (p_patch->>'prix')::INTEGER ELSE prix END,
      badge = CASE WHEN p_patch ? 'badge' THEN p_patch->>'badge' ELSE badge END,
      position = CASE WHEN p_patch ? 'position' AND NULLIF(p_patch->>'position', '') IS NOT NULL THEN (p_patch->>'position')::INTEGER ELSE position END,
      updated_at = NOW()
    WHERE id::text = p_pharmacy_id
    RETURNING * INTO v_updated;
  END IF;

  v_new_snap := jsonb_strip_nulls(jsonb_build_object(
    'nom', v_updated.nom,
    'status', v_updated.status,
    'validated_at', v_updated.validated_at,
    'is_active', v_updated.is_active,
    'is_pending', v_updated.is_pending,
    'is_verified', v_updated.is_verified,
    'subscription_status', v_updated.subscription_status,
    'subscription_plan', v_updated.subscription_plan,
    'subscription_end_at', v_updated.subscription_end_at,
    'plan', v_updated.plan,
    'prix', v_updated.prix,
    'is_premium', v_updated.is_premium,
    'etoile_doree', v_updated.etoile_doree,
    'is_always_visible', v_updated.is_always_visible
  ));

  INSERT INTO public.audit_logs (
    actor_id,
    actor_role,
    actor_email,
    action,
    target_id,
    target_type,
    old_value,
    new_value,
    ip_address
  ) VALUES (
    'super_admin',
    'SUPER_ADMIN',
    NULLIF(lower(trim(coalesce(p_actor_email, ''))), ''),
    v_action,
    p_pharmacy_id,
    'pharmacy',
    v_old_snap,
    v_new_snap,
    NULLIF(trim(coalesce(p_ip_address, '')), '')
  );

  RETURN jsonb_build_object('ok', true, 'pharmacy', to_jsonb(v_updated) - 'mot_de_passe');
END;
$$;

-- RPC dédiée de validation Super Admin : gère à la fois public.pharmacies ET public.pharmacies_pending
CREATE OR REPLACE FUNCTION public.admin_approve_pharmacy(
  p_pending_id TEXT,
  p_status TEXT DEFAULT 'approved',
  p_actor_email TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL,
  p_server_proof TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_target_status TEXT := CASE WHEN lower(trim(coalesce(p_status, ''))) = 'published' THEN 'published' ELSE 'approved' END;
  v_now TIMESTAMPTZ := NOW();
  v_pending_rec RECORD;
  v_pending JSONB := NULL;
  v_existing public.pharmacies%ROWTYPE;
  v_updated public.pharmacies%ROWTYPE;
  v_target_id TEXT;
  v_has_paid BOOLEAN := false;
  v_final_sub_status TEXT := 'AFFICHAGE_SIMPLE';
  v_old_status TEXT := 'pending';
  v_pending_email TEXT := '';
  v_pending_phone TEXT := '';
BEGIN
  IF v_role <> 'service_role' AND NOT public._verify_super_admin_proof(p_server_proof) THEN
    RAISE EXCEPTION 'Accès refusé : validation réservée au Super Admin';
  END IF;

  PERFORM set_config('app.super_admin_bypass', 'true', true);

  -- 1. Chercher la ligne existante dans pharmacies par ID
  SELECT * INTO v_existing
  FROM public.pharmacies
  WHERE id::text = p_pending_id
  LIMIT 1;

  -- 2. Chercher dans pharmacies_pending (compatibilité historique) via JSONB sûr
  IF to_regclass('public.pharmacies_pending') IS NOT NULL THEN
    SELECT * INTO v_pending_rec
    FROM public.pharmacies_pending
    WHERE id::text = p_pending_id
    LIMIT 1;
    IF FOUND THEN
      v_pending := to_jsonb(v_pending_rec);
      v_pending_email := lower(trim(COALESCE(v_pending->>'email_pro', '')));
      v_pending_phone := trim(COALESCE(v_pending->>'phone', ''));
    END IF;
  END IF;

  -- 3. Si absente par ID dans pharmacies, chercher par email_pro ou téléphone
  IF v_existing.id IS NULL AND v_pending IS NOT NULL THEN
    IF v_pending_email <> '' THEN
      SELECT * INTO v_existing
      FROM public.pharmacies
      WHERE lower(trim(email_pro)) = v_pending_email
      ORDER BY is_active DESC
      LIMIT 1;
    END IF;
    IF v_existing.id IS NULL AND v_pending_phone <> '' THEN
      SELECT * INTO v_existing
      FROM public.pharmacies
      WHERE phone = v_pending_phone OR tel = v_pending_phone
      ORDER BY is_active DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_existing.id IS NOT NULL THEN
    v_old_status := COALESCE(NULLIF(v_existing.status, ''), 'pending');
    v_has_paid := (
      upper(COALESCE(v_existing.subscription_status, '')) IN ('ACTIVE', 'STAR_MENSUEL', 'STAR_ANNUEL', 'POPULAIRE_MENSUEL', 'POPULAIRE_ANNUEL', 'STANDARD', 'PREMIUM', 'ANNUEL_90K')
      AND (
        lower(COALESCE(v_existing.plan, '')) LIKE '%star%'
        OR lower(COALESCE(v_existing.plan, '')) LIKE '%populaire%'
        OR lower(COALESCE(v_existing.plan, '')) LIKE '%standard%'
        OR lower(COALESCE(v_existing.plan, '')) LIKE '%annuel%'
        OR COALESCE(v_existing.is_premium, false) = true
        OR COALESCE(v_existing.etoile_doree, false) = true
      )
    );
    v_final_sub_status := CASE
      WHEN v_has_paid THEN v_existing.subscription_status
      ELSE 'AFFICHAGE_SIMPLE'
    END;

    UPDATE public.pharmacies
    SET
      status = v_target_status,
      validated_at = v_now,
      is_pending = false,
      is_active = true,
      is_verified = true,
      is_registered = true,
      subscription_status = v_final_sub_status,
      updated_at = v_now
    WHERE id = v_existing.id
    RETURNING * INTO v_updated;

    v_target_id := v_updated.id::text;
  ELSIF v_pending IS NOT NULL THEN
    INSERT INTO public.pharmacies (
      id,
      nom,
      phone,
      tel,
      adresse,
      quartier,
      horaires,
      titulaire,
      ifu,
      numero_ordre,
      email_pro,
      mot_de_passe,
      piece_url,
      photo_url,
      lat,
      lng,
      plan,
      prix,
      subscription_status,
      status,
      validated_at,
      is_registered,
      is_pending,
      is_active,
      is_verified,
      is_garde,
      is_online,
      created_at,
      updated_at
    ) VALUES (
      (v_pending->>'id')::uuid,
      COALESCE(NULLIF(trim(COALESCE(v_pending->>'nom', '')), ''), 'Pharmacie'),
      v_pending_phone,
      v_pending_phone,
      COALESCE(v_pending->>'adresse', ''),
      COALESCE(NULLIF(trim(COALESCE(v_pending->>'quartier', '')), ''), 'Lomé'),
      '24h/24',
      COALESCE(NULLIF(trim(COALESCE(v_pending->>'titulaire', '')), ''), 'Pharmacien Titulaire'),
      NULLIF(trim(COALESCE(v_pending->>'ifu', '')), ''),
      NULLIF(trim(COALESCE(v_pending->>'numero_ordre', '')), ''),
      NULLIF(v_pending_email, ''),
      NULLIF(trim(COALESCE(v_pending->>'mot_de_passe', '')), ''),
      NULLIF(trim(COALESCE(v_pending->>'piece_url', '')), ''),
      NULLIF(trim(COALESCE(v_pending->>'photo_url', '')), ''),
      COALESCE(NULLIF(v_pending->>'lat', '')::DOUBLE PRECISION, 6.1319),
      COALESCE(NULLIF(v_pending->>'lng', '')::DOUBLE PRECISION, 1.2228),
      'register',
      25000,
      'AFFICHAGE_SIMPLE',
      v_target_status,
      v_now,
      true,
      false,
      true,
      true,
      false,
      false,
      COALESCE(NULLIF(v_pending->>'created_at', '')::TIMESTAMPTZ, v_now),
      v_now
    )
    ON CONFLICT (id) DO UPDATE SET
      status = v_target_status,
      validated_at = v_now,
      is_pending = false,
      is_active = true,
      is_verified = true,
      is_registered = true,
      updated_at = v_now
    RETURNING * INTO v_updated;

    v_target_id := v_updated.id::text;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  -- Nettoyer pharmacies_pending & pre_inscriptions
  IF to_regclass('public.pharmacies_pending') IS NOT NULL THEN
    DELETE FROM public.pharmacies_pending
    WHERE id::text = p_pending_id
       OR id::text = v_target_id
       OR (COALESCE(v_updated.email_pro, '') <> '' AND lower(trim(email_pro)) = lower(trim(v_updated.email_pro)));
  END IF;

  IF to_regclass('public.pre_inscriptions') IS NOT NULL THEN
    UPDATE public.pre_inscriptions
    SET statut = 'approved', updated_at = v_now
    WHERE id::text = p_pending_id
       OR (COALESCE(v_updated.email_pro, '') <> '' AND lower(trim(email)) = lower(trim(v_updated.email_pro)))
       OR (COALESCE(v_updated.phone, '') <> '' AND telephone = v_updated.phone);
  END IF;

  -- Nettoyer éventuels doublons is_pending = true dans pharmacies
  DELETE FROM public.pharmacies
  WHERE id::text <> v_target_id
    AND COALESCE(is_pending, false) = true
    AND (
      (COALESCE(v_updated.email_pro, '') <> '' AND lower(trim(email_pro)) = lower(trim(v_updated.email_pro)))
      OR (COALESCE(v_updated.phone, '') <> '' AND phone = v_updated.phone)
    );

  -- Audit log immuable
  INSERT INTO public.audit_logs (
    actor_id,
    actor_role,
    actor_email,
    action,
    target_id,
    target_type,
    old_value,
    new_value,
    ip_address
  ) VALUES (
    'super_admin',
    'SUPER_ADMIN',
    NULLIF(lower(trim(coalesce(p_actor_email, ''))), ''),
    'VALIDATE_PHARMACY',
    v_target_id,
    'pharmacy',
    jsonb_build_object('status', v_old_status, 'is_pending', true, 'is_active', false),
    jsonb_build_object(
      'status', v_updated.status,
      'validated_at', v_updated.validated_at,
      'is_pending', v_updated.is_pending,
      'is_active', v_updated.is_active,
      'subscription_status', v_updated.subscription_status
    ),
    NULLIF(trim(coalesce(p_ip_address, '')), '')
  );

  RETURN jsonb_build_object('ok', true, 'pharmacy', to_jsonb(v_updated) - 'mot_de_passe');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reject_pharmacy(
  p_pending_id TEXT,
  p_actor_email TEXT DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL,
  p_server_proof TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_role <> 'service_role' AND NOT public._verify_super_admin_proof(p_server_proof) THEN
    RAISE EXCEPTION 'Accès refusé : rejet réservé au Super Admin';
  END IF;

  PERFORM set_config('app.super_admin_bypass', 'true', true);

  UPDATE public.pharmacies
  SET
    status = 'rejected',
    is_pending = false,
    is_active = false,
    updated_at = v_now
  WHERE id::text = p_pending_id;

  IF to_regclass('public.pharmacies_pending') IS NOT NULL THEN
    UPDATE public.pharmacies_pending
    SET status = 'rejected'
    WHERE id::text = p_pending_id;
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
    ip_address
  ) VALUES (
    'super_admin',
    'SUPER_ADMIN',
    NULLIF(lower(trim(coalesce(p_actor_email, ''))), ''),
    'REJECT_PHARMACY',
    p_pending_id,
    'pharmacy',
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'rejected', 'is_pending', false, 'is_active', false),
    NULLIF(trim(coalesce(p_ip_address, '')), '')
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_approve_pharmacy(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_approve_pharmacy(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_reject_pharmacy(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_reject_pharmacy(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

-- Recréer view_pharmacies_garde (inclut status & validated_at, exclut toujours mot_de_passe, piece_url, ifu, numero_ordre)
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
    EXECUTE 'GRANT SELECT ON public.view_pharmacies_garde TO anon, authenticated, service_role';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
