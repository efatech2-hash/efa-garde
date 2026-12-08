import React, { useState } from 'react';
import { setSession } from '../lib/auth';
import {
  loginExistingClientInDB,
  registerNewOrRecoverClientInDB,
  normalizeClientPhone,
  isValidUuid,
} from '../services/store';
import {
  ArrowLeft,
  CheckCircle,
  LogIn,
  Mail,
  User,
  UserPlus,
} from 'lucide-react';
import { Logo } from '../components/Logo';

interface AuthClientProps {
  onSuccess: () => void;
  onBackToRoles?: () => void;
}

type AuthMode = 'choose' | 'login' | 'register' | 'welcome';

export const AuthClient: React.FC<AuthClientProps> = ({
  onSuccess,
  onBackToRoles,
}) => {
  const [mode, setMode] = useState<AuthMode>('choose');
  const [nom, setNom] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [welcomeTitle, setWelcomeTitle] = useState('');
  const [welcomeSubtitle, setWelcomeSubtitle] = useState('');

  const handleSelectMode = (nextMode: 'login' | 'register') => {
    setError(null);
    setMode(nextMode);
  };

  const handleLoginExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNom = nom.trim().replace(/\s+/g, ' ');
    const phoneNorm = normalizeClientPhone(phone);

    if (cleanNom.length < 2 || !phoneNorm.isValid) {
      setError('Nom ou numéro introuvable. Vérifie ou crée un nouveau compte.');
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const result = await loginExistingClientInDB({
        nom: cleanNom,
        numero_whatsapp: phoneNorm.canonical,
      });

      if (!result.ok) {
        setError(result.error);
        setLoading(false);
        return;
      }

      const client = result.client;
      const clientPhone =
        client.telephone || client.numero_whatsapp || phoneNorm.canonical;

      setSession({
        role: 'client',
        phone: clientPhone,
        pharmacieNom: client.nom,
        createdAt: new Date().toISOString(),
      });

      setNom(client.nom);
      setWelcomeTitle(`Bienvenue sur EFA GARDE, ${client.nom} !`);
      setWelcomeSubtitle(
        'Connexion réussie. Accès direct aux pharmacies de garde...'
      );
      setLoading(false);
      setMode('welcome');

      setTimeout(() => {
        onSuccess();
      }, 700);
    } catch {
      setError('Nom ou numéro introuvable. Vérifie ou crée un nouveau compte.');
      setLoading(false);
    }
  };

  const handleRegisterNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNom = nom.trim().replace(/\s+/g, ' ');
    const phoneNorm = normalizeClientPhone(phone);
    const cleanEmail = email.trim().toLowerCase();

    if (cleanNom.length < 2) {
      setError('Veuillez renseigner votre nom complet.');
      return;
    }
    if (!phoneNorm.isValid) {
      setError(
        'Veuillez entrer un numéro de téléphone valide (ex: 90 12 34 56).'
      );
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const { client, recoveredExisting } = await registerNewOrRecoverClientInDB({
        nom: cleanNom,
        numero_whatsapp: phoneNorm.canonical,
        email: cleanEmail || undefined,
      });

      const clientPhone =
        client.telephone || client.numero_whatsapp || phoneNorm.canonical;

      setSession({
        role: 'client',
        phone: clientPhone,
        pharmacieNom: client.nom,
        createdAt: new Date().toISOString(),
      });

      setNom(client.nom);
      if (recoveredExisting) {
        setWelcomeTitle("Bienvenue, on t'a retrouvé");
        setWelcomeSubtitle(
          `Compte retrouvé (${client.nom}). Accès direct à la carte...`
        );
      } else {
        setWelcomeTitle(`Bienvenue sur EFA GARDE, ${client.nom} !`);
        setWelcomeSubtitle(
          'Votre compte client est enregistré. Accès direct à la carte de Lomé...'
        );
      }

      setLoading(false);
      setMode('welcome');

      setTimeout(() => {
        onSuccess();
      }, recoveredExisting ? 1100 : 700);
    } catch (err) {
      console.warn('Erreur inscription client:', err);
      const rawStoredId =
        localStorage.getItem('client_id') ||
        localStorage.getItem('efa_client_id');
      const fallbackId = isValidUuid(rawStoredId)
        ? rawStoredId.trim()
        : crypto.randomUUID();
      localStorage.setItem('client_id', fallbackId);
      localStorage.setItem('efa_client_id', fallbackId);
      localStorage.setItem('efa_client_nom', cleanNom);
      localStorage.setItem('efa_client_whatsapp', phoneNorm.canonical);
      setSession({
        role: 'client',
        phone: phoneNorm.canonical,
        pharmacieNom: cleanNom,
        createdAt: new Date().toISOString(),
      });
      localStorage.setItem('role', 'client');
      localStorage.setItem('efa_garde_role', 'client');
      setLoading(false);
      onSuccess();
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl relative overflow-hidden">
        {/* Glow */}
        <div className="absolute -top-12 -right-12 w-48 h-48 bg-[#0b5cb5]/10 rounded-full blur-2xl pointer-events-none" />

        {/* Header */}
        <div className="text-center space-y-2 mb-6">
          <div className="w-16 h-16 rounded-2xl bg-white mx-auto flex items-center justify-center p-2 shadow-lg shadow-blue-950/30">
            <Logo className="w-full h-full" variant="blue" />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
            EFA GARDE • Espace Client
          </h1>
          <p className="text-xs text-slate-400">
            {mode === 'choose' && 'Accès immédiat aux pharmacies de garde'}
            {mode === 'login' && 'Entrez votre nom et votre numéro'}
            {mode === 'register' && 'Inscription rapide sans code WhatsApp'}
            {mode === 'welcome' && 'Connexion validée'}
          </p>
        </div>

        {/* ÉCRAN 1 : 2 CHOIX BIEN VISIBLES */}
        {mode === 'choose' && (
          <div className="space-y-3.5">
            <button
              type="button"
              onClick={() => handleSelectMode('login')}
              className="w-full min-h-[56px] py-4 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-base shadow-xl shadow-emerald-600/25 transition-all flex items-center justify-center gap-3 cursor-pointer active:scale-95"
            >
              <LogIn className="w-5 h-5 shrink-0" />
              <span>J'AI DÉJÀ UN COMPTE</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectMode('register')}
              className="w-full min-h-[56px] py-4 px-5 rounded-2xl bg-[#0b5cb5] hover:bg-blue-600 text-white font-black text-base shadow-xl shadow-blue-900/30 transition-all flex items-center justify-center gap-3 cursor-pointer active:scale-95"
            >
              <UserPlus className="w-5 h-5 shrink-0" />
              <span>JE SUIS NOUVEAU</span>
            </button>

            <div className="p-3 bg-slate-800/40 rounded-xl text-[11px] text-slate-400 border border-slate-800 text-center">
              ✓ Entrée directe sans code WhatsApp ni SMS
              <br />
              ✓ Retrouvez vos discussions en un clic
            </div>

            {onBackToRoles && (
              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={onBackToRoles}
                  className="text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  ← Changer de rôle
                </button>
              </div>
            )}
          </div>
        )}

        {/* ÉCRAN 2 : J'AI DÉJÀ UN COMPTE */}
        {mode === 'login' && (
          <form onSubmit={handleLoginExisting} className="space-y-4">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode('choose');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Retour aux choix</span>
            </button>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Nom (tel qu'à l'inscription) :
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3.5 text-slate-400">
                  <User className="w-5 h-5" />
                </span>
                <input
                  type="text"
                  required
                  placeholder="Ex: Koffi Mensah"
                  value={nom}
                  onChange={(e) => setNom(e.target.value)}
                  className="w-full h-14 bg-slate-800 text-white pl-12 pr-4 rounded-xl border border-slate-700 text-base focus:outline-none focus:border-emerald-500 transition-colors shadow-inner"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Numéro de téléphone / WhatsApp :
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3.5 text-xs text-slate-400 font-mono">
                  +228
                </span>
                <input
                  type="tel"
                  required
                  placeholder="90 12 34 56"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full h-14 bg-slate-800 text-white pl-16 pr-4 rounded-xl border border-slate-700 font-mono text-base focus:outline-none focus:border-emerald-500 transition-colors shadow-inner"
                />
              </div>
            </div>

            {error && (
              <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 p-3 rounded-xl text-center font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] py-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-base shadow-xl shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50"
            >
              <LogIn className="w-5 h-5" />
              <span>{loading ? 'Vérification...' : 'Entrer'}</span>
            </button>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => handleSelectMode('register')}
                className="text-xs text-blue-400 hover:text-blue-300 font-semibold transition-colors cursor-pointer"
              >
                Pas encore de compte ? Je suis nouveau →
              </button>
            </div>
          </form>
        )}

        {/* ÉCRAN 3 : JE SUIS NOUVEAU */}
        {mode === 'register' && (
          <form onSubmit={handleRegisterNew} className="space-y-4">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode('choose');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Retour aux choix</span>
            </button>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Votre nom complet :
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3.5 text-slate-400">
                  <User className="w-5 h-5" />
                </span>
                <input
                  type="text"
                  required
                  placeholder="Ex: Koffi Mensah"
                  value={nom}
                  onChange={(e) => setNom(e.target.value)}
                  className="w-full h-14 bg-slate-800 text-white pl-12 pr-4 rounded-xl border border-slate-700 text-base focus:outline-none focus:border-emerald-500 transition-colors shadow-inner"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Numéro de téléphone / WhatsApp (+228 Togo) :
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3.5 text-xs text-slate-400 font-mono">
                  +228
                </span>
                <input
                  type="tel"
                  required
                  placeholder="90 12 34 56"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full h-14 bg-slate-800 text-white pl-16 pr-4 rounded-xl border border-slate-700 font-mono text-base focus:outline-none focus:border-emerald-500 transition-colors shadow-inner"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Email (optionnel) :
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3.5 text-slate-400">
                  <Mail className="w-5 h-5" />
                </span>
                <input
                  type="email"
                  placeholder="Ex: koffi@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-12 bg-slate-800 text-white pl-12 pr-4 rounded-xl border border-slate-700 text-sm focus:outline-none focus:border-emerald-500 transition-colors shadow-inner"
                />
              </div>
            </div>

            {error && (
              <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 p-3 rounded-xl text-center font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] py-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-base shadow-xl shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50"
            >
              <UserPlus className="w-5 h-5" />
              <span>
                {loading ? 'Enregistrement...' : 'Créer mon compte et Entrer'}
              </span>
            </button>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => handleSelectMode('login')}
                className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold transition-colors cursor-pointer"
              >
                Déjà inscrit ? J'ai déjà un compte →
              </button>
            </div>
          </form>
        )}

        {/* ÉCRAN 4 : BIENVENUE */}
        {mode === 'welcome' && (
          <div className="text-center py-6 space-y-3 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center border border-emerald-500/40">
              <CheckCircle className="w-10 h-10" />
            </div>
            <h2 className="text-2xl font-black text-white">
              {welcomeTitle || `Bienvenue sur EFA GARDE, ${nom || 'Patient'} !`}
            </h2>
            <p className="text-xs text-slate-300">
              {welcomeSubtitle ||
                'Votre compte client est enregistré. Accès direct à la carte de Lomé...'}
            </p>
            <div className="pt-2">
              <span className="inline-block w-6 h-6 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin"></span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AuthClient;
