import React, { useState, useEffect } from 'react';
import {
  getRegistrationPaymentToken,
  RegistrationPaymentToken,
} from '../lib/paymentTokens';
import { Logo } from '../components/Logo';
import { RegisterPharmacyModal } from '../components/RegisterPharmacyModal';
import {
  Clock,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  CreditCard,
  MessageCircle,
} from 'lucide-react';

interface PharmacienRegisterPageProps {
  onSuccess: () => void;
  onNavigateToLogin: () => void;
  onNavigateToPayment: () => void;
  onBackToMap: () => void;
}

export const PharmacienRegisterPage: React.FC<PharmacienRegisterPageProps> = ({
  onSuccess,
  onNavigateToLogin,
  onNavigateToPayment,
  onBackToMap,
}) => {
  // 1. VÉRIFICATION DU TOKEN DE PAIEMENT 25.000 FCFA
  const [paymentToken, setPaymentToken] =
    useState<RegistrationPaymentToken | null>(() =>
      getRegistrationPaymentToken()
    );
  const [submitted, setSubmitted] = useState(false);
  const [submittedDetails, setSubmittedDetails] = useState<{
    nom: string;
    numeroOrdre?: string;
  } | null>(null);

  const rawWhatsapp = (
    import.meta.env.VITE_WHATSAPP_NUMBER || '22896100972'
  ).replace(/[^0-9]/g, '');

  const whatsappUrl = `https://wa.me/${rawWhatsapp}?text=${encodeURIComponent(
    `Bonjour EFA TECH, je souhaite payer les 25.000F pour enregistrer ma pharmacie.`
  )}`;

  useEffect(() => {
    setPaymentToken(getRegistrationPaymentToken());
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 py-8 px-4 sm:px-6 flex flex-col justify-center items-center font-sans antialiased text-slate-100 relative">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 animate-in fade-in duration-200">
        {/* Navigation retour */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <button
            onClick={onBackToMap}
            className="text-xs font-bold text-slate-400 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Retour à la carte</span>
          </button>

          <span className="text-xs font-mono text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
            Enregistrement Officiel
          </span>
        </div>

        {/* Brand header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-white p-1.5 mx-auto flex items-center justify-center shadow-md">
            <Logo className="w-full h-full" variant="blue" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
            Formulaire Enregistrement Pharmacie
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Agrément et référencement officiel des officines de Lomé (Togo)
          </p>
        </div>

        {/* SI PAS DE TOKEN DE PAIEMENT 25K : BLOQUER & TOAST */}
        {!paymentToken && !submitted ? (
          <div className="py-6 space-y-5 text-center animate-in zoom-in-95 duration-200">
            <div className="p-4 rounded-2xl bg-amber-500/15 border-2 border-amber-500/40 text-amber-200 text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-amber-900/20">
              <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
              <span>Veuillez d&apos;abord payer les 25.000 FCFA</span>
            </div>

            <div className="p-5 rounded-2xl bg-slate-800/40 border border-slate-800 text-xs text-slate-300 space-y-2 text-left leading-relaxed">
              <p className="font-bold text-white text-sm">
                Vérification Obligatoire
              </p>
              <p>
                Pour garantir la sécurité des patients de Lomé et lutter contre
                les fausses officines, l&apos;enregistrement nécessite le
                règlement préalable de <strong>25.000 FCFA</strong> via WhatsApp
                (+228 96 10 09 72).
              </p>
              <p className="text-slate-400 text-[11px]">
                Une fois le paiement validé et votre code à 4 chiffres saisi sur
                la page de paiement, le formulaire officiel sera instantanément
                débloqué.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[56px] py-4 px-6 rounded-2xl bg-[#25D366] hover:bg-[#20ba59] active:bg-[#1da850] text-slate-950 font-black text-sm sm:text-base shadow-2xl shadow-[#25D366]/40 transition-all flex items-center justify-center gap-2.5 cursor-pointer text-center active:scale-98 border-2 border-emerald-300"
              >
                <MessageCircle className="w-5 h-5 sm:w-6 sm:h-6 fill-slate-950 text-slate-950 shrink-0" />
                <span>Payer 25.000F via WhatsApp</span>
              </a>

              <button
                onClick={onNavigateToPayment}
                className="w-full min-h-[50px] py-3.5 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm shadow-xl shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98"
              >
                <CreditCard className="w-5 h-5" />
                <span>Aller à la page de paiement (25.000 FCFA)</span>
              </button>

              <button
                onClick={onNavigateToLogin}
                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Déjà enregistré ? Se connecter à mon compte →
              </button>
            </div>
          </div>
        ) : submitted ? (
          <div className="text-center py-6 space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center border border-emerald-500/40">
              <CheckCircle2 className="w-10 h-10" />
            </div>

            <h2 className="text-2xl font-black text-white">
              Demande enregistrée !
            </h2>

            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-sm font-semibold flex items-start gap-3 text-left">
              <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-extrabold text-amber-300">
                  Statut : En attente de validation admin
                </p>
                <p className="text-xs text-amber-200/80 mt-1">
                  Paiement 25.000 FCFA vérifié et token consommé. Votre dossier
                  {submittedDetails?.numeroOrdre
                    ? ` (agrément ${submittedDetails.numeroOrdre})`
                    : ''}{' '}
                  est en cours d&apos;examen par l&apos;administration EFA
                  GARDE. Votre officine sera activée sous 24h en affichage
                  simple.
                </p>
              </div>
            </div>

            <div className="pt-4 flex flex-col sm:flex-row gap-3">
              <button
                onClick={onBackToMap}
                className="flex-1 py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm transition-all cursor-pointer"
              >
                Retour à la carte publique
              </button>
              <button
                onClick={onNavigateToLogin}
                className="flex-1 py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm transition-all cursor-pointer"
              >
                Accéder à la connexion
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <RegisterPharmacyModal
              isOpen={true}
              variant="embedded"
              mode="pharmacy_pending"
              paymentToken={paymentToken}
              onClose={() => {}}
              onSuccess={(newPharma) => {
                setPaymentToken(null);
                setSubmittedDetails({
                  nom: newPharma.nom,
                  numeroOrdre: newPharma.numero_ordre,
                });
                setSubmitted(true);
                onSuccess();
              }}
            />

            <div className="text-center pt-2">
              <button
                type="button"
                onClick={onNavigateToLogin}
                className="text-xs text-slate-400 hover:text-emerald-400 font-bold transition-colors cursor-pointer"
              >
                Déjà inscrit ? Se connecter à mon Dashboard →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PharmacienRegisterPage;
