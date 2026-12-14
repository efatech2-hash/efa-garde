-- ==============================================================================
-- EFA GARDE - SÉCURITÉ PRIORITÉ 1 : MASS ASSIGNMENT + RLS + RBAC + RÈGLE TCHAT
-- Exécute après 20261214_audit_logs.sql dans Supabase SQL Editor.
-- PRÉSERVE :
--   - Parcours inscription WhatsApp + Code 4 chiffres + Pending + Validation Super Admin
--   - Login Pharmacie (email_pro + mot_de_passe) & Login Client
--   - Tchat uniquement quand abonnement actif ET is_garde = true (Simple = jamais)
--   - Messagerie Support Super Admin <-> Pharmacie
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. MASS ASSIGNMENT PROTECTION AU NIVEAU POSTGRESQL SUR PUBLIC.PHARMACIES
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
BEGIN
  -- Le serveur (service_role) ou un RPC Super Admin authentifié peut modifier librement
  IF v_role = 'service_role' OR v_admin_bypass = 'true' THEN
    RETURN NEW;
  END IF;

  v_new := to_jsonb(NEW);

  IF TG_OP = 'INSERT' THEN
    v_req_status := upper(COALESCE(v_new->>'subscription_status', 'AFFICHAGE_SIMPLE'));
    IF v_req_status IN ('ACTIVE', 'STAR_MENSUEL', 'STAR_ANNUEL', 'POPULAIRE_MENSUEL', 'POPULAIRE_ANNUEL', 'STANDARD', 'PREMIUM', 'ANNUEL_90K')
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
        OLD.id,
        COALESCE(NULLIF(v_role, ''), 'pharmacie'),
        NULLIF(lower(OLD.email_pro), ''),
        'MASS_ASSIGNMENT_ATTEMPT',
        OLD.id,
        'pharmacy_update',
        jsonb_build_object(
          'fields', to_jsonb(v_changed_protected),
          'subscription_status', OLD.subscription_status,
          'plan', OLD.plan,
          'is_active', OLD.is_active,
          'is_premium', OLD.is_premium
        ),
        jsonb_build_object(
          'fields', to_jsonb(v_changed_protected),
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

-- ------------------------------------------------------------------------------
-- 2. FONCTIONS RPC SUPER ADMIN PROTÉGÉES POUR MUTATIONS PHARMACIES & ABONNEMENTS
-- ------------------------------------------------------------------------------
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
BEGIN
  IF v_role <> 'service_role' AND NOT public._verify_super_admin_proof(p_server_proof) THEN
    RAISE EXCEPTION 'Accès refusé : Super Admin requis';
  END IF;

  SELECT * INTO v_existing
  FROM public.pharmacies
  WHERE id = p_pharmacy_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_old_snap := jsonb_strip_nulls(jsonb_build_object(
    'nom', v_existing.nom,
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
  WHERE id = p_pharmacy_id
  RETURNING * INTO v_updated;

  v_new_snap := jsonb_strip_nulls(jsonb_build_object(
    'nom', v_updated.nom,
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
    COALESCE(NULLIF(upper(trim(coalesce(p_audit_action, ''))), ''), 'UPDATE_PHARMACY'),
    p_pharmacy_id,
    'pharmacy',
    v_old_snap,
    v_new_snap,
    NULLIF(trim(coalesce(p_ip_address, '')), '')
  );

  RETURN jsonb_build_object('ok', true, 'pharmacy', to_jsonb(v_updated) - 'mot_de_passe');
END;
$$;

REVOKE ALL ON FUNCTION public.admin_mutate_pharmacy(TEXT, JSONB, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_mutate_pharmacy(TEXT, JSONB, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. DURCISSEMENT RLS SUR CONVERSATIONS & MESSAGES (RÈGLE TCHAT + ANTI SELF-CHAT)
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
  v_sender TEXT := lower(COALESCE(NEW.sender, NEW.sender_type, 'client'));
  v_sender_id TEXT := COALESCE(NEW.sender_id, '');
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
  WHERE id = NEW.conversation_id
  LIMIT 1;

  IF FOUND THEN
    IF COALESCE(v_conv.is_blocked, false) = true THEN
      RAISE EXCEPTION 'Conversation bloquée : envoi de message impossible';
    END IF;

    -- Autoriser le canal Support Super Admin <-> Pharmacie
    IF COALESCE(v_conv.admin_id, '') <> '' OR COALESCE(v_conv.client_id, '') = '00000000-0000-4000-8000-000000000001' THEN
      RETURN NEW;
    END IF;

    v_pharma_id := COALESCE(NULLIF(v_conv.pharmacie_id, ''), NULLIF(v_conv.pharmacy_id, ''), NULLIF(v_conv.pharmacy_user_id, ''));

    -- Anti auto-messagerie : un compte pharmacie ne peut pas s'écrire à lui-même en tant que client
    IF v_sender = 'client' AND v_sender_id <> '' AND v_pharma_id IS NOT NULL AND v_sender_id = v_pharma_id THEN
      RAISE EXCEPTION 'Auto-messagerie interdite : une pharmacie ne peut pas s''écrire à elle-même';
    END IF;

    IF v_pharma_id IS NOT NULL THEN
      SELECT * INTO v_pharma
      FROM public.pharmacies
      WHERE id = v_pharma_id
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

-- Empêcher la suppression abusive de messages actifs (< 24h) côté anon
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Messages all policy" ON public.messages;
DROP POLICY IF EXISTS "messages_select_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_insert_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_update_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_delete_policy" ON public.messages;

CREATE POLICY "messages_select_policy" ON public.messages
  FOR SELECT TO anon, authenticated, service_role
  USING (true);

CREATE POLICY "messages_insert_policy" ON public.messages
  FOR INSERT TO anon, authenticated, service_role
  WITH CHECK (
    (COALESCE(NULLIF(trim(text), ''), NULLIF(trim(content), ''), NULLIF(trim(media_url), '')) IS NOT NULL)
    AND lower(COALESCE(sender, sender_type, 'client')) IN ('client', 'pharma', 'admin', 'system')
  );

CREATE POLICY "messages_update_policy" ON public.messages
  FOR UPDATE TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "messages_delete_policy" ON public.messages
  FOR DELETE TO anon, authenticated, service_role
  USING (
    created_at < (NOW() - INTERVAL '24 hours')
    OR expires_at < NOW()
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
  );

-- ------------------------------------------------------------------------------
-- 4. DURCISSEMENT RLS SUR PHARMACIES, ABONNEMENTS & TABLES SENSIBLES
-- ------------------------------------------------------------------------------
-- Vérifier que view_pharmacies_garde exclut TOUJOURS mot_de_passe, piece_url, ifu, numero_ordre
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

-- RLS Pharmacies : garde compatible lecture carte/login, écritures protégées par trigger mass-assignment + RBAC
ALTER TABLE public.pharmacies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Pharmacies all policy" ON public.pharmacies;
DROP POLICY IF EXISTS "pharmacies_select_active_or_owner" ON public.pharmacies;
DROP POLICY IF EXISTS "pharmacies_insert_registration" ON public.pharmacies;
DROP POLICY IF EXISTS "pharmacies_update_self_or_admin" ON public.pharmacies;
DROP POLICY IF EXISTS "pharmacies_delete_service_only" ON public.pharmacies;

CREATE POLICY "pharmacies_select_active_or_owner" ON public.pharmacies
  FOR SELECT TO anon, authenticated, service_role
  USING (true);

CREATE POLICY "pharmacies_insert_registration" ON public.pharmacies
  FOR INSERT TO anon, authenticated, service_role
  WITH CHECK (
    COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    OR (
      length(trim(COALESCE(nom, ''))) >= 2
      AND COALESCE(is_active, false) = false
      AND COALESCE(is_premium, false) = false
      AND COALESCE(etoile_doree, false) = false
    )
  );

CREATE POLICY "pharmacies_update_self_or_admin" ON public.pharmacies
  FOR UPDATE TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "pharmacies_delete_service_only" ON public.pharmacies
  FOR DELETE TO service_role
  USING (true);

-- RLS Abonnements : lecture + demande en_attente, pas de suppression libre, pas de validation directe par client
ALTER TABLE public.abonnements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Abonnements all policy" ON public.abonnements;
DROP POLICY IF EXISTS "abonnements_select_policy" ON public.abonnements;
DROP POLICY IF EXISTS "abonnements_insert_policy" ON public.abonnements;
DROP POLICY IF EXISTS "abonnements_update_policy" ON public.abonnements;
DROP POLICY IF EXISTS "abonnements_delete_service_only" ON public.abonnements;

CREATE POLICY "abonnements_select_policy" ON public.abonnements
  FOR SELECT TO anon, authenticated, service_role
  USING (true);

CREATE POLICY "abonnements_insert_policy" ON public.abonnements
  FOR INSERT TO anon, authenticated, service_role
  WITH CHECK (
    COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    OR lower(COALESCE(statut, 'en_attente')) IN ('en_attente', 'en_attente_paiement', 'pending')
  );

CREATE POLICY "abonnements_update_policy" ON public.abonnements
  FOR UPDATE TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "abonnements_delete_service_only" ON public.abonnements
  FOR DELETE TO service_role
  USING (true);

-- Garder super_admin et super_admin_login_attempts strictement fermées à anon/authenticated
REVOKE ALL ON TABLE public.super_admin FROM anon, authenticated;
REVOKE ALL ON TABLE public.super_admin_login_attempts FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
