import React, { useEffect, useState } from 'react';
import { Pub } from '../types';
import {
  getPublicites,
  getTodayDateStr,
  isPubCurrentlyActive,
  isPubVisibleInEspacePub,
  loadActivePubs,
  normalizePubPosition,
  subscribeToStore,
} from '../services/store';
import {
  Megaphone,
  ExternalLink,
  MessageCircle,
  Sparkles,
  Calendar,
  ShieldCheck,
  CheckCircle2,
  Building,
  Image as ImageIcon,
} from 'lucide-react';

interface EspacePubPageProps {
  onBackToMap?: () => void;
}

function getSafeExternalUrl(rawUrl?: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const EspacePubPage: React.FC<EspacePubPageProps> = () => {
  const [pubs, setPubs] = useState<Pub[]>(() => loadActivePubs());
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const filterVisiblePubs = (list: Pub[]): Pub[] => {
    const today = getTodayDateStr();
    const isPharma =
      typeof window !== 'undefined' &&
      (localStorage.getItem('efa_garde_role') === 'pharma' ||
        localStorage.getItem('role') === 'pharma');

    return list.filter((pub) => {
      if (!isPubCurrentlyActive(pub, today)) return false;
      const normPos = normalizePubPosition(pub.position);
      if (!normPos || normPos === 'espace_pub' || normPos === 'accueil') {
        return true;
      }
      return isPubVisibleInEspacePub(pub, isPharma);
    });
  };

  useEffect(() => {
    let active = true;
    const unsub = subscribeToStore(() => {
      if (active) {
        setPubs(loadActivePubs());
      }
    });

    (async () => {
      try {
        console.log('[EspacePubPage] Chargement public des publicités actives...');
        const { pubs: loadedPubs, error } = await getPublicites();
        if (!active) return;
        if (error) {
          console.error('[EspacePubPage] Erreur lecture publicités:', error);
          setFetchError(error);
        } else {
          setFetchError(null);
        }
        const visible = filterVisiblePubs(loadedPubs);
        console.log('[EspacePubPage] Publicités actives visibles:', visible.length);
        setPubs(visible);
      } catch (err: any) {
        if (!active) return;
        console.error('[EspacePubPage] Exception chargement publicités:', {
          message: err?.message,
          name: err?.name,
          stack: err?.stack,
          err,
        });
        setFetchError(err?.message || String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const rawWhatsapp = (import.meta.env.VITE_WHATSAPP_NUMBER || '22896100972').replace(/[^0-9]/g, '');
  const whatsappPubContactUrl = `https://wa.me/${rawWhatsapp}?text=${encodeURIComponent(
    "Bonjour EFA GARDE, je souhaite diffuser une publicité sponsorisée pour mon entreprise / produit de santé sur votre application à Lomé."
  )}`;

  return (
    <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-8 pb-28 font-sans antialiased">
      {/* Hero Header */}
      <div className="text-center space-y-3 max-w-2xl mx-auto animate-in fade-in duration-200">
        <span className="px-3.5 py-1.5 rounded-full text-xs font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1.5 shadow-sm">
          <Megaphone className="w-4 h-4 text-emerald-400" />
          Offres Partenaires Santé & Bien-être
        </span>
        <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight">
          Espace Pub 📢
        </h1>
        <p className="text-sm sm:text-base text-slate-300 leading-relaxed font-normal">
          Retrouvez les meilleures offres de nos partenaires officiels à Lomé : laboratoires, mutuelles et assurances santé, matériel médical et parapharmacie.
        </p>
      </div>

      {/* CTA BANNER : "Faites votre pub ici - Contactez-nous" bouton WhatsApp */}
      <div className="relative overflow-hidden bg-gradient-to-r from-emerald-900/60 via-slate-900 to-slate-900 border border-emerald-500/40 rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="space-y-2 text-center md:text-left">
          <div className="flex items-center justify-center md:justify-start gap-2 text-emerald-400 font-extrabold text-xs uppercase tracking-wider">
            <Sparkles className="w-4 h-4" />
            Visibilité Maximale à Lomé
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-white">
            Faites votre pub ici — Contactez-nous
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 max-w-xl">
            Touchez quotidiennement des milliers de patients et professionnels de santé en recherche active de pharmacies et produits médicaux à Lomé.
          </p>
        </div>

        <a
          href={whatsappPubContactUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 px-6 py-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-sm sm:text-base shadow-xl shadow-emerald-500/30 transition-all transform active:scale-95 flex items-center gap-3 cursor-pointer"
        >
          <MessageCircle className="w-5 h-5 fill-current" />
          <span>Contacter par WhatsApp</span>
        </a>
      </div>

      {fetchError && (
        <div className="bg-red-950/50 border border-red-500/40 rounded-2xl px-4 py-3 text-xs text-red-200 text-center">
          Erreur lors du chargement des publicités : {fetchError}
        </div>
      )}

      {/* Grid 2 colonnes cards pub ou Etat vide */}
      {loading && pubs.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-3xl p-10 text-center text-slate-400 text-sm">
          Chargement des offres partenaires...
        </div>
      ) : pubs.length === 0 ? (
        <div className="bg-slate-900 border border-emerald-500/30 rounded-3xl p-8 sm:p-10 text-center space-y-4 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center mx-auto">
            <Megaphone className="w-7 h-7" />
          </div>
          <h3 className="text-lg sm:text-xl font-black text-white">
            Espace publicitaire disponible - Contactez-nous
          </h3>
          <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
            Aucune campagne publicitaire n'est active en ce moment. Réservez cet emplacement pour promouvoir votre entreprise ou vos produits de santé.
          </p>
          <div className="pt-1">
            <a
              href={whatsappPubContactUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2.5 px-6 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-sm shadow-lg shadow-emerald-500/25 transition-all active:scale-95 cursor-pointer"
            >
              <MessageCircle className="w-5 h-5 fill-current" />
              <span>Contacter sur WhatsApp</span>
            </a>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {pubs.map((pub) => {
            const imgSrc = pub.image_url || pub.image;
            const company = pub.entreprise || pub.sponsor;
            const safeLink = getSafeExternalUrl(pub.lien);

            const cardContent = (
              <>
                {/* Image Container with Badge "Sponsorisé" */}
                <div className="relative h-52 sm:h-56 w-full overflow-hidden bg-slate-950 flex items-center justify-center">
                  {imgSrc ? (
                    <img
                      src={imgSrc}
                      alt={pub.titre}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      loading="lazy"
                    />
                  ) : (
                    <ImageIcon className="w-12 h-12 text-slate-700" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-transparent to-transparent opacity-60" />

                  {/* Badge Sponsorisé */}
                  <div className="absolute top-3.5 left-3.5 flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/90 text-white text-[11px] font-black uppercase tracking-wider shadow-lg backdrop-blur-md">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Sponsorisé</span>
                  </div>

                  {/* Prix Badge if available */}
                  {pub.prix && (
                    <div className="absolute bottom-3 right-3 px-3 py-1 rounded-xl bg-slate-900/90 border border-amber-500/40 text-amber-300 text-xs font-black shadow-lg backdrop-blur-md">
                      {pub.prix}
                    </div>
                  )}
                </div>

                {/* Content Body */}
                <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    {company && (
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                        <Building className="w-3.5 h-3.5" />
                        {company}
                      </span>
                    )}

                    <h3 className="text-base sm:text-lg font-black text-white leading-snug group-hover:text-emerald-300 transition-colors">
                      {pub.titre}
                    </h3>

                    {pub.description && (
                      <p className="text-xs sm:text-sm text-slate-300 leading-relaxed font-normal">
                        {pub.description}
                      </p>
                    )}
                  </div>

                  {/* Footer details & Action */}
                  <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    {pub.date_fin ? (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Calendar className="w-3.5 h-3.5 text-slate-500" />
                        <span>Valable jusqu'au {pub.date_fin}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">Offre continue</div>
                    )}

                    {safeLink && (
                      <span className="w-full sm:w-auto px-4 py-2 rounded-xl bg-slate-800 group-hover:bg-emerald-600 text-slate-200 group-hover:text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-sm">
                        <span>Voir l'offre</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </div>
                </div>
              </>
            );

            if (safeLink) {
              return (
                <a
                  key={pub.id}
                  href={safeLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-3xl overflow-hidden shadow-xl transition-all duration-300 flex flex-col hover:-translate-y-1 hover:shadow-2xl hover:shadow-emerald-950/20 cursor-pointer"
                >
                  {cardContent}
                </a>
              );
            }

            return (
              <div
                key={pub.id}
                className="group bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-xl transition-all duration-300 flex flex-col"
              >
                {cardContent}
              </div>
            );
          })}
        </div>
      )}

      {/* Assurance / Confiance Note */}
      <div className="p-4 bg-slate-900/60 border border-slate-800 rounded-2xl flex items-center justify-center gap-3 text-xs text-slate-400 text-center">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
        <span>
          Toutes les offres publiées sur EFA GARDE respectent la déontologie pharmaceutique et médicale en vigueur au Togo.
        </span>
      </div>
    </div>
  );
};
