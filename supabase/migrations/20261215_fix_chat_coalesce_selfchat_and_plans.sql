-- ==============================================================================
-- EFA GARDE - CORRECTION BUGS MAJEURS PRODUCTION
--   1. BUG 1 : Erreur SQL "COALESCE types timestamp with time zone and text cannot be matched"
--      sur messages INSERT (enforce_chat_rules_on_insert) et admin_mutate_pharmacy
--   2. BUG 2 : Visibilité & réciprocité tchat (texte/text/content, sender pharmacy -> pharma,
--      backfill pharmacy_id/client_id, anti auto-messagerie strict sans faux positif)
--   3. BUG 3 : Activation abonnements Super Admin (Star Mensuel 15k, Star Annuel 140k,
--      Standard 90k) atomique via RPC admin_activate_subscription + colonnes complètes
--
-- NE CASSE PAS : Inscription client, Validation pharmacie Super Admin, RLS / RBAC / Audit Logs.
-- ==============================================================================

-- 0. Supprimer temporairement la vue dépendante avant altération éventuelle des colonnes
DROP VIEW IF EXISTS public.view_pharmacies_garde;

-- 1. Helper sûr de conversion TEXT -> TIMESTAMPTZ (ne plante jamais sur texte invalide)
CREATE OR REPLACE FUNCTION public._safe_parse_timestamptz(p_val TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean TEXT := NULLIF(trim(coalesce(p_val, '')), '');
BEGIN
  IF v_clean IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN v_clean::TIMESTAMPTZ;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- 2. Garantir toutes les colonnes attendues sur public.pharmacies & uniformiser les types TIMESTAMPTZ
ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'register',
  ADD COLUMN IF NOT EXISTS prix INTEGER DEFAULT 25000,
  ADD COLUMN IF NOT EXISTS badge TEXT,
  ADD COLUMN IF NOT EXISTS position INTEGER DEFAULT 999,
  ADD COLUMN IF NOT EXISTS subscription_plan TEXT DEFAULT 'basic',
  ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'AFFICHAGE_SIMPLE',
  ADD COLUMN IF NOT EXISTS subscription_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_days_left INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_premium BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS etoile_doree BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_always_visible BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_pending BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_registered BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_garde BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_online BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

DO $$
DECLARE
  v_end_type TEXT;
  v_end_date_type TEXT;
BEGIN
  SELECT data_type INTO v_end_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'pharmacies'
    AND column_name = 'subscription_end';

  IF v_end_type IS NULL THEN
    ALTER TABLE public.pharmacies ADD COLUMN subscription_end TIMESTAMPTZ;
  ELSIF v_end_type <> 'timestamp with time zone' THEN
    ALTER TABLE public.pharmacies
      ALTER COLUMN subscription_end TYPE TIMESTAMPTZ
      USING public._safe_parse_timestamptz(subscription_end::text);
  END IF;

  SELECT data_type INTO v_end_date_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'pharmacies'
    AND column_name = 'subscription_end_date';

  IF v_end_date_type IS NULL THEN
    ALTER TABLE public.pharmacies ADD COLUMN subscription_end_date TIMESTAMPTZ;
  ELSIF v_end_date_type <> 'timestamp with time zone' THEN
    ALTER TABLE public.pharmacies
      ALTER COLUMN subscription_end_date TYPE TIMESTAMPTZ
      USING public._safe_parse_timestamptz(subscription_end_date::text);
  END IF;
END $$;

-- Synchroniser proprement les colonnes de date de fin (désormais toutes en TIMESTAMPTZ)
DO $$
BEGIN
  PERFORM set_config('app.super_admin_bypass', 'true', true);
  UPDATE public.pharmacies
  SET
    subscription_end_at = COALESCE(subscription_end_at, subscription_end, subscription_end_date),
    subscription_end = COALESCE(subscription_end, subscription_end_at, subscription_end_date),
    subscription_end_date = COALESCE(subscription_end_date, subscription_end_at, subscription_end)
  WHERE subscription_end_at IS NULL
     OR subscription_end IS NULL
     OR subscription_end_date IS NULL;
END $$;

-- 3. Garantir colonnes & contraintes saines sur public.messages et public.conversations
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS pharmacie_id TEXT,
  ADD COLUMN IF NOT EXISTS pharmacy_id TEXT,
  ADD COLUMN IF NOT EXISTS pharmacy_user_id TEXT,
  ADD COLUMN IF NOT EXISTS client_id TEXT,
  ADD COLUMN IF NOT EXISTS admin_id TEXT,
  ADD COLUMN IF NOT EXISTS last_message TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS unread_count_pharmacy INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unread_count_client INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_by TEXT,
  ADD COLUMN IF NOT EXISTS blocked_by_type TEXT,
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_reported BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS conversation_id TEXT,
  ADD COLUMN IF NOT EXISTS pharmacy_id TEXT,
  ADD COLUMN IF NOT EXISTS client_id TEXT,
  ADD COLUMN IF NOT EXISTS sender_id TEXT,
  ADD COLUMN IF NOT EXISTS receiver_id TEXT,
  ADD COLUMN IF NOT EXISTS sender_type TEXT,
  ADD COLUMN IF NOT EXISTS sender TEXT,
  ADD COLUMN IF NOT EXISTS texte TEXT,
  ADD COLUMN IF NOT EXISTS text TEXT,
  ADD COLUMN IF NOT EXISTS content TEXT,
  ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS media_url TEXT,
  ADD COLUMN IF NOT EXISTS audio_duration INTEGER,
  ADD COLUMN IF NOT EXISTS is_read BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '24 hours');

-- Normaliser les messages existants ('pharmacy' -> 'pharma', synchronisation texte/text/content)
UPDATE public.messages
SET
  sender = CASE
    WHEN lower(coalesce(sender, '')) IN ('pharma', 'pharmacy') THEN 'pharma'
    WHEN lower(coalesce(sender, '')) = '' AND lower(coalesce(sender_type, '')) IN ('pharma', 'pharmacy') THEN 'pharma'
    ELSE COALESCE(NULLIF(lower(sender), ''), NULLIF(lower(sender_type), ''), 'client')
  END,
  sender_type = CASE
    WHEN lower(coalesce(sender_type, '')) IN ('pharma', 'pharmacy') THEN 'pharma'
    WHEN lower(coalesce(sender_type, '')) = '' AND lower(coalesce(sender, '')) IN ('pharma', 'pharmacy') THEN 'pharma'
    ELSE COALESCE(NULLIF(lower(sender_type), ''), NULLIF(lower(sender), ''), 'client')
  END,
  texte = COALESCE(NULLIF(texte, ''), NULLIF(text, ''), NULLIF(content, '')),
  text = COALESCE(NULLIF(text, ''), NULLIF(texte, ''), NULLIF(content, '')),
  content = COALESCE(NULLIF(content, ''), NULLIF(texte, ''), NULLIF(text, ''))
WHERE sender IS NULL
   OR sender_type IS NULL
   OR lower(coalesce(sender, '')) = 'pharmacy'
   OR lower(coalesce(sender_type, '')) = 'pharmacy'
   OR texte IS NULL
   OR text IS NULL
   OR content IS NULL;

-- Mettre à jour la contrainte CHECK sender_type pour accepter 'pharma', 'pharmacy', 'admin', 'client', 'system'
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_sender_type_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_sender_type_check
  CHECK (sender_type IS NULL OR lower(sender_type) IN ('client', 'pharma', 'pharmacy', 'admin', 'system'));

-- Mettre à jour la policy INSERT messages pour accepter texte / text / content / media_url et 'pharmacy'
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "messages_insert_policy" ON public.messages;
CREATE POLICY "messages_insert_policy" ON public.messages
  FOR INSERT TO anon, authenticated, service_role
  WITH CHECK (
    (
      COALESCE(
        NULLIF(trim(texte), ''),
        NULLIF(trim(text), ''),
        NULLIF(trim(content), ''),
        NULLIF(trim(media_url), '')
      ) IS NOT NULL
    )
    AND lower(COALESCE(NULLIF(trim(sender), ''), NULLIF(trim(sender_type), ''), 'client'))
        IN ('client', 'pharma', 'pharmacy', 'admin', 'system')
  );

-- 4. Réécriture complète & typée sans erreur COALESCE de enforce_chat_rules_on_insert()
CREATE OR REPLACE FUNCTION public.enforce_chat_rules_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv public.conversations%ROWTYPE;
  v_pharma_id TEXT;
  v_client_id TEXT;
  v_pharma public.pharmacies%ROWTYPE;
  v_raw_sender TEXT := lower(COALESCE(NULLIF(trim(NEW.sender::text), ''), NULLIF(trim(NEW.sender_type::text), ''), 'client'));
  v_sender TEXT := CASE
    WHEN v_raw_sender IN ('pharma', 'pharmacy') THEN 'pharma'
    ELSE v_raw_sender
  END;
  v_sender_id TEXT := COALESCE(NULLIF(trim(NEW.sender_id::text), ''), '');
  v_receiver_id TEXT := COALESCE(NULLIF(trim(NEW.receiver_id::text), ''), '');
  v_msg_body TEXT := COALESCE(NULLIF(NEW.texte, ''), NULLIF(NEW.text, ''), NULLIF(NEW.content, ''));
  v_is_admin_support BOOLEAN;
  v_sub_status TEXT;
  v_plan TEXT;
  v_end TIMESTAMPTZ;
  v_has_paid_active BOOLEAN := false;
BEGIN
  -- Normaliser les colonnes de message pour garantir la visibilité immédiate côté client & pharmacie
  NEW.sender := v_sender;
  NEW.sender_type := v_sender;
  IF v_msg_body IS NOT NULL THEN
    NEW.texte := COALESCE(NULLIF(NEW.texte, ''), v_msg_body);
    NEW.text := COALESCE(NULLIF(NEW.text, ''), v_msg_body);
    NEW.content := COALESCE(NULLIF(NEW.content, ''), v_msg_body);
  END IF;
  NEW.created_at := COALESCE(NEW.created_at, NOW());
  NEW.expires_at := COALESCE(NEW.expires_at, NEW.created_at + INTERVAL '24 hours');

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

    v_pharma_id := COALESCE(
      NULLIF(trim(v_conv.pharmacie_id::text), ''),
      NULLIF(trim(v_conv.pharmacy_id::text), ''),
      NULLIF(trim(v_conv.pharmacy_user_id::text), '')
    );
    v_client_id := NULLIF(trim(v_conv.client_id::text), '');

    -- Backfill propre si la requête d'insertion n'a pas envoyé pharmacy_id ou client_id
    IF NULLIF(trim(coalesce(NEW.pharmacy_id::text, '')), '') IS NULL AND v_pharma_id IS NOT NULL THEN
      NEW.pharmacy_id := v_pharma_id;
    END IF;
    IF NULLIF(trim(coalesce(NEW.client_id::text, '')), '') IS NULL AND v_client_id IS NOT NULL THEN
      NEW.client_id := v_client_id;
    END IF;

    -- Autoriser le canal Support Super Admin <-> Pharmacie
    IF COALESCE(NULLIF(trim(v_conv.admin_id::text), ''), '') <> ''
       OR COALESCE(v_client_id, '') = '00000000-0000-4000-8000-000000000001' THEN
      RETURN NEW;
    END IF;

    -- Anti auto-messagerie stricte (jamais de faux positif quand une pharmacie répond à un vrai client)
    IF v_sender_id <> '' AND v_receiver_id <> '' AND v_sender_id = v_receiver_id THEN
      RAISE EXCEPTION 'Auto-messagerie interdite : expéditeur et destinataire identiques';
    END IF;
    IF v_sender = 'client' AND v_sender_id <> '' AND v_pharma_id IS NOT NULL AND v_sender_id = v_pharma_id THEN
      RAISE EXCEPTION 'Auto-messagerie interdite : une pharmacie ne peut pas s''écrire à elle-même';
    END IF;
    IF v_sender = 'pharma' AND v_sender_id <> '' AND v_client_id IS NOT NULL AND v_sender_id = v_client_id THEN
      RAISE EXCEPTION 'Auto-messagerie interdite : identifiant client identique à la pharmacie';
    END IF;

    IF v_pharma_id IS NOT NULL THEN
      SELECT * INTO v_pharma
      FROM public.pharmacies
      WHERE id::text = v_pharma_id
      LIMIT 1;

      IF FOUND THEN
        v_sub_status := upper(COALESCE(v_pharma.subscription_status, ''));
        v_plan := lower(COALESCE(v_pharma.plan, ''));
        -- Tous les champs dates sont convertis sûrement en TIMESTAMPTZ (aucun mélange TIMESTAMPTZ/TEXT)
        v_end := COALESCE(
          v_pharma.subscription_end_at,
          public._safe_parse_timestamptz(to_jsonb(v_pharma)->>'subscription_end'),
          public._safe_parse_timestamptz(to_jsonb(v_pharma)->>'subscription_end_date')
        );

        v_has_paid_active := (
          v_sub_status IN ('STAR_MENSUEL', 'STAR_ANNUEL', 'POPULAIRE_MENSUEL', 'POPULAIRE_ANNUEL', 'STANDARD', 'PREMIUM', 'ANNUEL_90K', 'ACTIVE')
          OR v_plan IN ('populaire_mensuel', 'populaire_annuel', 'star_mensuel', 'star_annuel', 'annuel_90k', 'annual', 'standard', 'premium')
          OR COALESCE(v_pharma.is_premium, false) = true
          OR COALESCE(v_pharma.etoile_doree, false) = true
        ) AND v_sub_status <> 'AFFICHAGE_SIMPLE'
          AND (v_end IS NULL OR v_end > NOW());

        -- RÈGLE OFFICIELLE :
        --   Client -> Pharmacie : abonnement payant actif ET is_garde = true
        --   Pharmacie -> Client : abonnement payant actif (peut répondre aux fils ouverts)
        IF v_sender = 'client' AND (NOT v_has_paid_active OR COALESCE(v_pharma.is_garde, false) IS NOT TRUE) THEN
          RAISE EXCEPTION 'Tchat indisponible : la pharmacie doit être de garde avec un abonnement actif';
        END IF;
        IF v_sender = 'pharma' AND NOT v_has_paid_active THEN
          RAISE EXCEPTION 'Tchat indisponible : un abonnement actif est requis pour répondre aux messages';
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

-- 5. Garantir colonnes sur public.abonnements (compatibilité pharmacie_id / pharmacy_id)
ALTER TABLE public.abonnements
  ADD COLUMN IF NOT EXISTS pharmacy_id TEXT,
  ADD COLUMN IF NOT EXISTS pharmacie_id TEXT,
  ADD COLUMN IF NOT EXISTS entreprise_id TEXT,
  ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.abonnements DROP CONSTRAINT IF EXISTS abonnements_pharmacie_id_fkey;
ALTER TABLE public.abonnements DROP CONSTRAINT IF EXISTS abonnements_pharmacy_id_fkey;

-- 6. Mise à jour sûre de admin_mutate_pharmacy (aucun cast mixte CASE TIMESTAMPTZ vs TEXT)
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
  v_next_end_at TIMESTAMPTZ;
  v_next_end TIMESTAMPTZ;
  v_next_end_date TIMESTAMPTZ;
  v_next_start_at TIMESTAMPTZ;
  v_next_validated_at TIMESTAMPTZ;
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

  v_next_validated_at := CASE
    WHEN p_patch ? 'validated_at' THEN public._safe_parse_timestamptz(p_patch->>'validated_at')
    ELSE v_existing.validated_at
  END;
  v_next_start_at := CASE
    WHEN p_patch ? 'subscription_start_at' THEN public._safe_parse_timestamptz(p_patch->>'subscription_start_at')
    ELSE v_existing.subscription_start_at
  END;
  v_next_end_at := CASE
    WHEN p_patch ? 'subscription_end_at' THEN public._safe_parse_timestamptz(p_patch->>'subscription_end_at')
    WHEN p_patch ? 'subscription_end' THEN public._safe_parse_timestamptz(p_patch->>'subscription_end')
    WHEN p_patch ? 'subscription_end_date' THEN public._safe_parse_timestamptz(p_patch->>'subscription_end_date')
    ELSE v_existing.subscription_end_at
  END;
  v_next_end := CASE
    WHEN p_patch ? 'subscription_end' THEN public._safe_parse_timestamptz(p_patch->>'subscription_end')
    WHEN p_patch ? 'subscription_end_at' THEN v_next_end_at
    ELSE v_existing.subscription_end
  END;
  v_next_end_date := CASE
    WHEN p_patch ? 'subscription_end_date' THEN public._safe_parse_timestamptz(p_patch->>'subscription_end_date')
    WHEN p_patch ? 'subscription_end_at' OR p_patch ? 'subscription_end' THEN COALESCE(v_next_end_at, v_next_end)
    ELSE v_existing.subscription_end_date
  END;

  PERFORM set_config('app.super_admin_bypass', 'true', true);

  IF v_action = 'VALIDATE_PHARMACY' THEN
    UPDATE public.pharmacies
    SET
      status = CASE
        WHEN p_patch ? 'status' AND lower(COALESCE(p_patch->>'status', '')) IN ('approved', 'published', 'pending', 'rejected')
          THEN lower(p_patch->>'status')
        ELSE 'approved'
      END,
      validated_at = COALESCE(v_next_validated_at, NOW()),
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
      validated_at = v_next_validated_at,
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
      subscription_start_at = v_next_start_at,
      subscription_end_at = v_next_end_at,
      subscription_end = v_next_end,
      subscription_end_date = v_next_end_date,
      subscription_days_left = CASE WHEN p_patch ? 'subscription_days_left' AND NULLIF(p_patch->>'subscription_days_left', '') IS NOT NULL THEN (p_patch->>'subscription_days_left')::INTEGER ELSE subscription_days_left END,
      plan = CASE WHEN p_patch ? 'plan' THEN p_patch->>'plan' ELSE plan END,
      prix = CASE WHEN p_patch ? 'prix' AND NULLIF(p_patch->>'prix', '') IS NOT NULL THEN (p_patch->>'prix')::INTEGER ELSE prix END,
      badge = CASE WHEN p_patch ? 'badge' THEN p_patch->>'badge' ELSE badge END,
      position = CASE WHEN p_patch ? 'position' AND NULLIF(p_patch->>'position', '') IS NOT NULL THEN (p_patch->>'position')::INTEGER ELSE position END,
      updated_at = NOW()
    WHERE id::text = p_pharmacy_id
    RETURNING * INTO v_updated;

    IF v_action = 'CHANGE_PLAN' AND upper(COALESCE(p_patch->>'subscription_status', '')) = 'AFFICHAGE_SIMPLE' THEN
      UPDATE public.abonnements
      SET
        statut = 'remplace',
        expire_le = NOW(),
        updated_at = NOW()
      WHERE (pharmacie_id::text = p_pharmacy_id OR pharmacy_id::text = p_pharmacy_id)
        AND statut = 'paye_valide';
    END IF;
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

-- 7. RPC atomique dédiée Super Admin : Activation directe d'un abonnement (Star Mensuel, Star Annuel, Standard 90k)
CREATE OR REPLACE FUNCTION public.admin_activate_subscription(
  p_pharmacy_id TEXT,
  p_plan_type TEXT,
  p_duration_days INTEGER DEFAULT NULL,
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
  v_now TIMESTAMPTZ := NOW();
  v_norm_plan TEXT := lower(trim(coalesce(p_plan_type, '')));
  v_is_star_annuel BOOLEAN;
  v_is_star_mensuel BOOLEAN;
  v_is_premium BOOLEAN;
  v_days INTEGER;
  v_end TIMESTAMPTZ;
  v_plan_val TEXT;
  v_sub_plan TEXT;
  v_abn_plan TEXT;
  v_prix INTEGER;
  v_position INTEGER;
  v_badge TEXT;
  v_abn_id TEXT;
BEGIN
  IF v_role <> 'service_role' AND NOT public._verify_super_admin_proof(p_server_proof) THEN
    RAISE EXCEPTION 'Accès refusé : activation réservée au Super Admin';
  END IF;

  SELECT * INTO v_existing
  FROM public.pharmacies
  WHERE id::text = p_pharmacy_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pharmacie introuvable en base de données');
  END IF;

  v_is_star_annuel := v_norm_plan IN ('premium_140k', 'populaire_annuel', 'star_annuel');
  v_is_star_mensuel := v_norm_plan IN ('premium_15k', 'populaire_mensuel', 'star_mensuel');
  v_is_premium := v_is_star_annuel OR v_is_star_mensuel;

  v_days := COALESCE(
    NULLIF(p_duration_days, 0),
    CASE WHEN v_is_star_mensuel THEN 30 ELSE 365 END
  );
  v_end := v_now + (v_days || ' days')::INTERVAL;

  IF v_is_star_annuel THEN
    v_plan_val := 'populaire_annuel';
    v_sub_plan := 'premium';
    v_abn_plan := 'star_annuel';
    v_prix := 140000;
    v_position := 0;
    v_badge := 'POPULAIRE';
  ELSIF v_is_star_mensuel THEN
    v_plan_val := 'populaire_mensuel';
    v_sub_plan := 'premium';
    v_abn_plan := 'star_mensuel';
    v_prix := 15000;
    v_position := 0;
    v_badge := 'POPULAIRE';
  ELSE
    v_plan_val := 'annual';
    v_sub_plan := 'basic';
    v_abn_plan := 'annuel_officine';
    v_prix := 90000;
    v_position := 1;
    v_badge := NULL;
  END IF;

  PERFORM set_config('app.super_admin_bypass', 'true', true);

  UPDATE public.pharmacies
  SET
    subscription_plan = v_sub_plan,
    subscription_status = 'ACTIVE',
    subscription_start_at = v_now,
    subscription_end_at = v_end,
    subscription_end = v_end,
    subscription_end_date = v_end,
    subscription_days_left = v_days,
    plan = v_plan_val,
    prix = v_prix,
    position = v_position,
    badge = v_badge,
    is_premium = v_is_premium,
    etoile_doree = v_is_premium,
    is_always_visible = v_is_premium,
    is_active = true,
    is_verified = true,
    is_registered = true,
    is_pending = false,
    status = CASE
      WHEN lower(coalesce(status, '')) IN ('approved', 'published') THEN status
      ELSE 'approved'
    END,
    validated_at = COALESCE(validated_at, v_now),
    updated_at = v_now
  WHERE id = v_existing.id
  RETURNING * INTO v_updated;

  -- Mettre à jour / créer la ligne dans public.abonnements (bypass RLS grâce à SECURITY DEFINER)
  SELECT id INTO v_abn_id
  FROM public.abonnements
  WHERE pharmacie_id::text = p_pharmacy_id
     OR pharmacy_id::text = p_pharmacy_id
  ORDER BY created_at DESC NULLS LAST
  LIMIT 1;

  IF v_abn_id IS NOT NULL THEN
    UPDATE public.abonnements
    SET
      statut = 'remplace',
      expire_le = v_now,
      updated_at = v_now
    WHERE (pharmacie_id::text = p_pharmacy_id OR pharmacy_id::text = p_pharmacy_id)
      AND id <> v_abn_id
      AND statut = 'paye_valide';

    UPDATE public.abonnements
    SET
      pharmacie_id = p_pharmacy_id,
      pharmacy_id = p_pharmacy_id,
      nom_pharmacie = COALESCE(NULLIF(v_updated.nom, ''), nom_pharmacie, 'Pharmacie'),
      plan = v_abn_plan,
      statut = 'paye_valide',
      montant = v_prix,
      date_debut = v_now,
      expire_le = v_end,
      validated_at = v_now,
      updated_at = v_now
    WHERE id = v_abn_id;
  ELSE
    INSERT INTO public.abonnements (
      id,
      pharmacie_id,
      pharmacy_id,
      entreprise_id,
      nom_pharmacie,
      plan,
      statut,
      montant,
      date_debut,
      expire_le,
      validated_at,
      created_at,
      updated_at
    ) VALUES (
      gen_random_uuid()::text,
      p_pharmacy_id,
      p_pharmacy_id,
      p_pharmacy_id,
      COALESCE(NULLIF(v_updated.nom, ''), 'Pharmacie'),
      v_abn_plan,
      'paye_valide',
      v_prix,
      v_now,
      v_end,
      v_now,
      v_now,
      v_now
    );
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
    'CHANGE_PLAN',
    p_pharmacy_id,
    'pharmacy',
    jsonb_strip_nulls(jsonb_build_object(
      'plan', v_existing.plan,
      'subscription_status', v_existing.subscription_status,
      'subscription_end_at', v_existing.subscription_end_at,
      'is_premium', v_existing.is_premium
    )),
    jsonb_strip_nulls(jsonb_build_object(
      'plan', v_updated.plan,
      'subscription_plan', v_updated.subscription_plan,
      'subscription_status', v_updated.subscription_status,
      'subscription_end_at', v_updated.subscription_end_at,
      'prix', v_updated.prix,
      'is_premium', v_updated.is_premium,
      'etoile_doree', v_updated.etoile_doree
    )),
    NULLIF(trim(coalesce(p_ip_address, '')), '')
  );

  RETURN jsonb_build_object('ok', true, 'pharmacy', to_jsonb(v_updated) - 'mot_de_passe');
END;
$$;

REVOKE ALL ON FUNCTION public._safe_parse_timestamptz(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._safe_parse_timestamptz(TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_mutate_pharmacy(TEXT, JSONB, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_mutate_pharmacy(TEXT, JSONB, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_activate_subscription(TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_activate_subscription(TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

-- 8. Recréer view_pharmacies_garde (exclut toujours mot_de_passe, piece_url, ifu, numero_ordre)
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
