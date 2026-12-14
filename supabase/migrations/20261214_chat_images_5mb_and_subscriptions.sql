-- ==============================================================================
-- EFA GARDE - BUCKET CHAT-IMAGES 5 Mo + COLONNES ABONNEMENT PHARMACIES + CLEANUP 24H
-- ==============================================================================

-- 1. S'assurer que les colonnes d'abonnement existent sur public.pharmacies
ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS subscription_plan TEXT DEFAULT 'basic',
  ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'AFFICHAGE_SIMPLE',
  ADD COLUMN IF NOT EXISTS subscription_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_end_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_days_left INTEGER,
  ADD COLUMN IF NOT EXISTS is_premium BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS etoile_doree BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS position INTEGER DEFAULT 999,
  ADD COLUMN IF NOT EXISTS is_always_visible BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS badge TEXT;

-- 2. Configurer le bucket chat-images (5 Mo max, images uniquement) et relever les buckets tchat existants à 5 Mo
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('chat-images', 'chat-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']),
  ('chat-media', 'chat-media', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg']),
  ('garde-photo', 'garde-photo', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']),
  ('garde-ordonnances', 'garde-ordonnances', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. Politiques Storage pour chat-images (upload, lecture publique, suppression 24h)
DROP POLICY IF EXISTS "chat_images_select_policy" ON storage.objects;
CREATE POLICY "chat_images_select_policy"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'chat-images');

DROP POLICY IF EXISTS "chat_images_insert_policy" ON storage.objects;
CREATE POLICY "chat_images_insert_policy"
  ON storage.objects FOR INSERT
  TO anon, authenticated
  WITH CHECK (bucket_id = 'chat-images');

DROP POLICY IF EXISTS "chat_images_delete_policy" ON storage.objects;
CREATE POLICY "chat_images_delete_policy"
  ON storage.objects FOR DELETE
  TO anon, authenticated
  USING (bucket_id = 'chat-images');

NOTIFY pgrst, 'reload schema';
