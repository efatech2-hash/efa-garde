import React, { useState } from 'react';
import { Pharmacie } from '../types';
import {
  loadPharmacies,
  syncPharmacyMemory,
  registerUserInDB,
  getSupabaseClient,
} from '../services/store';
import { setSession } from '../lib/auth';
import { checkRateLimit, verifyPasswordClient } from '../utils/security';
import { Logo } from '../components/Logo';
import { RegisterPharmacyModal } from '../components/RegisterPharmacyModal';
import {
  Shield,
  Lock,
  Mail,
  Building2,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  PlusCircle,
  X,
  Eye,
  EyeOff,
} from 'lucide-react';

interface PharmacienLoginPageProps {
  onSuccess: (pharmaId: string) => void;
  onBackToMap: () => void;
  onNavigateToRegister?: () => void;
}

export const PharmacienLoginPage: React.FC<PharmacienLoginPageProps> = ({
  onSuccess,
  onBackToMap,
  onNavigateToRegister,
}) => {
  const [pharmacies, setPharmacies] = useState<Pharmacie[]>(() => loadPharmacies());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const completePharmaLogin = (
    pharmaRow: any,
    normalizedEmail: string,
    authUserId?: string | null
  ) => {
    const { mot_de_passe: _omitPass, ...safeRow } = pharmaRow || {};
    const synced = syncPharmacyMemory(safeRow as Pharmacie);

    localStorage.setItem('role', 'pharma');
    localStorage.setItem('efa_garde_role', 'pharma');
    localStorage.removeItem('is_super_admin');
    localStorage.removeItem('super_admin_token');
    localStorage.setItem('pharma_id', synced.id);
    localStorage.setItem('efa_active_pharma_id', synced.id);

    setSession({
      role: 'pharma_active',
      pharmaId: synced.id,
      pharmacieNom: synced.nom,
      email: normalizedEmail,
      createdAt: new Date().toISOString(),
    });

    void registerUserInDB({
      auth_user_id: authUserId || null,
      email: normalizedEmail,
      nom: synced.titulaire || synced.nom || normalizedEmail,
      role: 'pharma',
      telephone: synced.tel || synced.phone || null,
      pharmacie_id: synced.id,
    });

    setLoading(false);
    onSuccess(synced.id);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const normalizedEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    if (!normalizedEmail || !cleanPassword) {
      setErrorMsg('Veuillez renseigner votre email et mot de passe.');
      return;
    }

    const rateCheck = checkRateLimit(
      `login_${normalizedEmail}`,
      5,
      60 * 1000,
      5 * 60 * 1000
    );
    if (!rateCheck.allowed) {
      setErrorMsg(
        `Trop de tentatives. Veuillez patienter ${rateCheck.retryAfterSeconds} secondes.`
      );
      return;
    }

    setLoading(true);

    try {
      const sb = getSupabaseClient();

      if (!sb) {
        setErrorMsg('Connexion Supabase non configurée dans cet environnement.');
        setLoading(false);
        return;
      }

      // 1. Recherche stricte dans public.pharmacies par email_pro (normalisé)
      let dbLookupError = false;
      let matchingRows: any[] = [];

      try {
        const { data: rows, error: lookupErr } = await sb
          .from('pharmacies')
          .select('*')
          .ilike('email_pro', normalizedEmail)
          .order('created_at', { ascending: false });

        if (lookupErr) {
          dbLookupError = true;
          console.error('SUPABASE ERROR', lookupErr);
        } else if (Array.isArray(rows)) {
          matchingRows = rows.filter(
            (r) =>
              String(r?.email_pro || '')
                .trim()
                .toLowerCase() === normalizedEmail
          );
        }

        // Tolérance éventuelle aux espaces blancs enregistrés sur d'anciennes lignes
        if (matchingRows.length === 0 && !lookupErr) {
          const { data: looseRows, error: looseErr } = await sb
            .from('pharmacies')
            .select('*')
            .ilike('email_pro', `%${normalizedEmail}%`)
            .order('created_at', { ascending: false });

          if (!looseErr && Array.isArray(looseRows)) {
            matchingRows = looseRows.filter(
              (r) =>
                String(r?.email_pro || '')
                  .trim()
                  .toLowerCase() === normalizedEmail
            );
          }
        }
      } catch (err) {
        dbLookupError = true;
        console.error('SUPABASE ERROR', err);
      }

      // Si absente de public.pharmacies, vérifier si une demande est en attente dans pharmacies_pending
      if (matchingRows.length === 0) {
        try {
          const { data: pendRows } = await sb
            .from('pharmacies_pending')
            .select('id, email_pro, mot_de_passe, status')
            .ilike('email_pro', normalizedEmail)
            .eq('status', 'pending')
            .limit(1);

          const pendMatch = (pendRows || []).find(
            (r: any) =>
              String(r?.email_pro || '')
                .trim()
                .toLowerCase() === normalizedEmail
          );

          if (pendMatch) {
            const pendPass =
              typeof pendMatch.mot_de_passe === 'string'
                ? pendMatch.mot_de_passe.trim()
                : '';
            const passOk = pendPass
              ? await verifyPasswordClient(cleanPassword, pendPass)
              : true;
            setErrorMsg(
              passOk
                ? "Votre pharmacie est en attente de validation par l'administrateur."
                : 'Email ou mot de passe incorrect.'
            );
            setLoading(false);
            return;
          }
        } catch {}

        setErrorMsg(
          dbLookupError
            ? 'Impossible de vérifier vos identifiants pour le moment.'
            : 'Email ou mot de passe incorrect.'
        );
        setLoading(false);
        return;
      }

      // 2. Séparer officines validées / actives vs en attente / désactivées
      const activeRows = matchingRows.filter(
        (r) => r.is_pending !== true && r.is_active !== false
      );
      const pendingRows = matchingRows.filter(
        (r) =>
          r.is_pending === true ||
          (r.is_active === false && r.is_verified === false)
      );
      const disabledRows = matchingRows.filter(
        (r) => r.is_pending !== true && r.is_active === false && r.is_verified !== false
      );

      // 2a. Vérification sur les officines validées et actives via mot_de_passe (hash salé ou legacy clair)
      for (const candidate of activeRows) {
        const storedHash =
          typeof candidate.mot_de_passe === 'string'
            ? candidate.mot_de_passe.trim()
            : '';
        if (storedHash) {
          const isValidStoredPass = await verifyPasswordClient(
            cleanPassword,
            storedHash
          );
          if (isValidStoredPass) {
            completePharmaLogin(candidate, normalizedEmail);
            return;
          }
        }
      }

      // 2b. Fallback Supabase Auth uniquement pour les anciens comptes gérés par Auth (et jamais sans correspondance email_pro)
      if (activeRows.length > 0) {
        try {
          const { data: signInData, error: signInError } =
            await sb.auth.signInWithPassword({
              email: normalizedEmail,
              password: cleanPassword,
            });

          if (!signInError && signInData?.session) {
            const metaPharmaId = signInData.user?.user_metadata?.pharmacy_id;
            const assignedRow = metaPharmaId
              ? activeRows.find((r) => r.id === metaPharmaId)
              : activeRows[0];

            if (assignedRow) {
              completePharmaLogin(
                assignedRow,
                normalizedEmail,
                signInData.user?.id || null
              );
              return;
            }
          }
        } catch {}
      }

      // 3. Si une officine correspondante est encore en attente de validation
      if (activeRows.length === 0 && pendingRows.length > 0) {
        const pendingCandidate = pendingRows[0];
        const pendingPass =
          typeof pendingCandidate.mot_de_passe === 'string'
            ? pendingCandidate.mot_de_passe.trim()
            : '';
        const pendingPassOk = pendingPass
          ? await verifyPasswordClient(cleanPassword, pendingPass)
          : true;

        setErrorMsg(
          pendingPassOk
            ? "Votre pharmacie est en attente de validation par l'administrateur."
            : 'Email ou mot de passe incorrect.'
        );
        setLoading(false);
        return;
      }

      // 4. Si officine désactivée après validation
      if (activeRows.length === 0 && disabledRows.length > 0) {
        const disabledCandidate = disabledRows[0];
        const disabledPass =
          typeof disabledCandidate.mot_de_passe === 'string'
            ? disabledCandidate.mot_de_passe.trim()
            : '';
        if (disabledPass && (await verifyPasswordClient(cleanPassword, disabledPass))) {
          setErrorMsg(
            "Cette pharmacie est actuellement désactivée. Contactez l'administration."
          );
          setLoading(false);
          return;
        }
      }

      setErrorMsg('Email ou mot de passe incorrect.');
      setLoading(false);
    } catch {
      setErrorMsg('Erreur lors de la connexion. Veuillez réessayer.');
      setLoading(false);
    }
  };

  const handleRegisterSuccess = (_newPharma: Pharmacie) => {
    setToastMessage('En attente validation');
    const updated = loadPharmacies();
    setPharmacies(updated);

    setTimeout(() => {
      setToastMessage(null);
    }, 6000);
  };

  return (
    <div className="min-h-screen bg-slate-950 py-10 px-4 sm:px-6 flex flex-col justify-center items-center font-sans antialiased relative">
      {/* Toast Notification : "En attente validation" */}
      {toastMessage && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[2000] w-[92%] max-w-md animate-in slide-in-from-top duration-300">
          <div className="bg-slate-900 border-2 border-emerald-500 text-white p-4 rounded-2xl shadow-2xl backdrop-blur-md flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/40">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-0.5">
                <div className="font-black text-sm text-emerald-300 flex items-center gap-1.5">
                  <span>{toastMessage}</span>
                  <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    Officine transmise
                  </span>
                </div>
                <div className="text-xs text-slate-300">
                  Votre pharmacie a bien été ajoutée et transmise pour validation administrative.
                </div>
              </div>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 animate-in fade-in duration-200">
        {/* Navigation retour */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <button
            onClick={onBackToMap}
            className="text-xs font-bold text-slate-400 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Retour à la carte</span>
          </button>

          <span className="text-[11px] font-mono text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
            /pharma/login
          </span>
        </div>

        {/* Brand header */}
        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-white p-1.5 mx-auto flex items-center justify-center shadow-lg shadow-blue-900/30">
            <Logo className="w-full h-full" variant="blue" />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
            Connexion Pharmacie de Garde
          </h1>
          <p className="text-xs text-slate-400">
            Espace sécurisé pour titulaires et pharmaciens de garde à Lomé
          </p>
        </div>

        {/* Formulaire de connexion stricte */}
        <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div className="p-3 bg-red-950/70 border border-red-500/50 rounded-xl text-red-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* 1. Input Email */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                Email professionnel :
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                <input
                  type="email"
                  required
                  placeholder="pharmacien@lomemed.tg"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white text-xs rounded-xl pl-9 pr-3 py-3 focus:outline-none focus:border-emerald-500 placeholder:text-slate-500 transition-colors shadow-inner"
                />
              </div>
            </div>

            {/* 2. Input Password */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                Mot de passe :
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 text-white text-xs rounded-xl pl-9 pr-10 py-3 focus:outline-none focus:border-emerald-500 placeholder:text-slate-500 transition-colors shadow-inner"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-gray-500 hover:text-gray-300 transition-colors p-1"
                  aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Submit button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-emerald-600/30 transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-98"
            >
              {loading ? (
                <span>Vérification en cours...</span>
              ) : (
                <>
                  <Shield className="w-4 h-4" />
                  <span>Se connecter / S'enregistrer</span>
                </>
              )}
            </button>
          </form>

        {/* 1. BOUTON ENREGISTRER NOUVELLE PHARMACIE (VERT FULL WIDTH) */}
        <div className="pt-4 border-t border-slate-800 space-y-2">
          <div className="text-center text-xs text-slate-400">
            Votre officine n'est pas encore référencée ?
          </div>
          <button
            type="button"
            onClick={() => {
              if (onNavigateToRegister) {
                onNavigateToRegister();
              } else {
                window.location.href = '/paiement-inscription';
              }
            }}
            className="w-full py-4 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm sm:text-base shadow-xl shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98"
          >
            <PlusCircle className="w-5 h-5 text-emerald-200" />
            <span>➕ Enregistrer ma pharmacie</span>
          </button>
          <div className="text-center text-[11px] text-slate-500 font-medium">
            Vérification officielle • Enregistrement 25.000 FCFA par T-Money / Moov Money
          </div>
        </div>
      </div>

      {/* Modal d'enregistrement nouvelle pharmacie */}
      <RegisterPharmacyModal
        isOpen={showRegisterModal}
        onClose={() => setShowRegisterModal(false)}
        onSuccess={handleRegisterSuccess}
      />
    </div>
  );
};

