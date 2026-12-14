export type PlanType =
  | 'free'
  | 'register'
  | 'top'
  | 'annual'
  | '60k'
  | 'populaire_mensuel'
  | 'populaire_annuel';

export type SubscriptionPlan = 'basic' | 'premium';
export type SubscriptionStatus =
  | 'AFFICHAGE_SIMPLE'
  | 'ACTIVE'
  | 'active'
  | 'inactive'
  | 'expired'
  | 'STAR_MENSUEL'
  | 'STAR_ANNUEL'
  | 'star_monthly'
  | 'star_annual'
  | 'STANDARD'
  | 'standard_annual'
  | 'STANDARD_1AN';

export interface Pharmacie {
  id: string;
  nom: string;
  tel: string;
  phone?: string;
  lat: number;
  lng: number;
  latitude?: number;
  longitude?: number;
  adresse: string;
  plan: PlanType;
  is_online: boolean;
  is_garde?: boolean;
  is_verified?: boolean;
  is_active?: boolean;
  is_registered?: boolean;
  subscription_plan?: SubscriptionPlan;
  subscription_status?: SubscriptionStatus;
  subscription_start_at?: string;
  subscription_end_at?: string;
  subscription_days_left?: number;
  subscription_end?: string;
  subscription_end_date?: string;
  is_premium?: boolean;
  etoile_doree?: boolean;
  position?: number;
  is_always_visible?: boolean;
  badge?: string;
  prix?: number;
  distanceKm?: number;
  is_pending?: boolean;
  quartier?: string;
  titulaire?: string;
  numero_ordre?: string;
  photo_url?: string;
  piece_url?: string;
  email_pro?: string;
  mot_de_passe?: string;
  itinerary_clicks?: number;
  horaires?: string;
  created_at?: string;
  updated_at?: string;
}

export type PubPosition = 'accueil' | 'espace_pub' | 'pharmacie';

export interface Pub {
  id: string;
  titre: string;
  entreprise?: string;
  image_url?: string;
  image?: string;
  lien: string;
  date_debut?: string;
  date_fin?: string;
  actif?: boolean;
  position?: PubPosition;
  note_tarif?: string;
  created_at?: string;
  prix?: string;
  description?: string;
  sponsor?: string;
}

export interface PharmaciePending {
  id: string;
  nom: string;
  quartier: string;
  adresse: string;
  phone: string;
  titulaire: string;
  ifu?: string;
  numero_ordre?: string;
  horaires?: string;
  is_garde?: boolean;
  piece_url?: string;
  email_pro?: string;
  mot_de_passe?: string;
  lat: number;
  lng: number;
  photo_url?: string;
  status: 'pending' | 'valide' | 'transferred' | 'approved' | 'rejected';
  created_at: string;
}

export interface Garde {
  id: string;
  pharmacy_id: string;
  pharmacie_id?: string;
  date_debut: string; // ISO string (timestamptz)
  date_fin: string;   // ISO string (timestamptz)
  type_garde?: string;
  created_at?: string;
}

export interface Conversation {
  id: string;
  client_id: string;
  pharmacy_id: string;
  pharmacie_id?: string;
  pharmacy_user_id?: string;
  admin_id?: string;
  last_message?: string;
  last_message_at?: string;
  unread_count_pharmacy?: number;
  unread_count_client?: number;
  is_blocked?: boolean;
  blocked_by?: string;
  blocked_by_type?: 'pharmacy' | 'client';
  blocked_at?: string;
  is_reported?: boolean;
  updated_at?: string;
  created_at?: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  pharmacy_id?: string;
  client_id?: string;
  sender_id?: string;
  receiver_id?: string;
  sender_type?: 'client' | 'pharma' | 'admin' | 'system';
  sender: 'client' | 'pharma' | 'admin';
  texte: string;
  is_read?: boolean;
  created_at: string;
  expires_at?: string; // created_at + 24h (suppression automatique 24h)
  type?: 'text' | 'image' | 'audio';
  media_url?: string;
  audio_duration?: number;
  delivery_status?: 'sending' | 'sent' | 'error';
}

export interface Signalement {
  id: string;
  conversation_id: string;
  reporter_id: string;
  reported_id: string;
  reason: 'Spam' | 'Harcèlement' | 'Injures' | 'Autre' | string;
  description?: string;
  status: 'pending' | 'resolved' | 'ignored' | 'banned';
  created_at: string;
  pharmacy_nom?: string;
  client_nom?: string;
}

export interface PresenceState {
  userId: string;
  role: 'client' | 'pharma';
  pharmacieId?: string;
  onlineAt: string;
}

export interface PharmacyDailyStat {
  pharmacie_id: string;
  date: string; // YYYY-MM-DD
  client_count: number;
}

export type PharmacyStatType = 'chat' | 'appel';

export interface PharmacyStatEvent {
  id?: string;
  pharmacy_id: string;
  client_id?: string | null;
  conversation_id?: string | null;
  type: PharmacyStatType;
  date: string; // YYYY-MM-DD
  created_at: string;
}

export interface Client {
  id: string;
  nom: string;
  telephone?: string;
  numero?: string;
  numero_whatsapp: string;
  email?: string;
  date_inscription: string;
  created_at?: string;
}

export interface DemandeAbonnement {
  id: string;
  nom_pharmacie: string;
  telephone: string;
  email?: string;
  montant: number;
  plan?: string;
  statut: 'en_attente' | 'paye_valide' | 'rejete';
  code_validation?: string;
  created_at: string;
  pharmacy_id?: string;
  pharmacie_id?: string;
  validated_at?: string;
  expire_le?: string;
}

export interface Abonnement {
  id: string;
  entreprise_id?: string;
  pharmacy_id?: string;
  pharmacie_id?: string;
  nom_pharmacie?: string;
  plan: string;
  statut: string;
  montant?: number;
  date_debut?: string;
  expire_le: string;
  created_at?: string;
  updated_at?: string;
  code_validation?: string;
}

