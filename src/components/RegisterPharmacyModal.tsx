import React, { useState } from 'react';
import { Pharmacie } from '../types';
import {
  addPendingPharmacy,
  createPharmacySuperAdmin,
  registerNewPharmacy,
  uploadMediaToSupabase,
} from '../services/store';
import { LOME_CENTER } from '../utils/geo';
import {
  getRegistrationPaymentToken,
  consumeRegistrationPaymentToken,
  RegistrationPaymentToken,
} from '../lib/paymentTokens';
import {
  validateUploadedFile,
  stripHtml,
  validateCoordinates,
  validatePhone,
  validateEmail,
} from '../utils/security';
import { isNetworkFetchError } from '../lib/supabase';
import {
  X,
  MapPin,
  Building,
  Phone,
  Clock,
  CheckCircle2,
  AlertCircle,
  Moon,
  Sun,
  Loader2,
  PlusCircle,
  Mail,
  Lock,
  Hash,
  ShieldCheck,
  FileText,
  Upload,
  Eye,
  EyeOff,
} from 'lucide-react';

export interface RegisterPharmacyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newPharma: Pharmacie) => void;
  userPosition?: { lat: number; lng: number } | null;
  mode?: 'pharmacy' | 'pharmacy_pending' | 'super_admin';
  variant?: 'modal' | 'embedded';
  paymentToken?: RegistrationPaymentToken | null;
}

export const RegisterPharmacyModal: React.FC<RegisterPharmacyModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  userPosition,
  mode = 'pharmacy',
  variant = 'modal',
  paymentToken: externalToken,
}) => {
  const isSuperAdminMode = mode === 'super_admin';
  const isPending25kMode = mode === 'pharmacy_pending';

  const activeToken =
    externalToken !== undefined ? externalToken : getRegistrationPaymentToken();

  const [emailPro, setEmailPro] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [confirmMotDePasse, setConfirmMotDePasse] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [nom, setNom] = useState('');
  const [ifu, setIfu] = useState('');
  const [numeroOrdre, setNumeroOrdre] = useState('');
  const [titulaire, setTitulaire] = useState('');
  const [tel, setTel] = useState('');
  const [quartier, setQuartier] = useState('');
  const [adresse, setAdresse] = useState('');
  const [horaires, setHoraires] = useState('24h/24');
  const [garde, setGarde] = useState<boolean>(false);

  const [lat, setLat] = useState<number | string>(
    userPosition ? userPosition.lat : LOME_CENTER.lat
  );
  const [lng, setLng] = useState<number | string>(
    userPosition ? userPosition.lng : LOME_CENTER.lng
  );
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsFeedback, setGpsFeedback] = useState<string | null>(null);

  const [piecePreview, setPiecePreview] = useState<string | null>(null);
  const [devanturePreview, setDevanturePreview] = useState<string | null>(null);
  const [pieceFile, setPieceFile] = useState<File | null>(null);
  const [devantureFile, setDevantureFile] = useState<File | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (variant === 'modal' && !isOpen) return null;

  const resetForm = () => {
    setEmailPro('');
    setMotDePasse('');
    setConfirmMotDePasse('');
    setNom('');
    setIfu('');
    setNumeroOrdre('');
    setTitulaire('');
    setTel('');
    setQuartier('');
    setAdresse('');
    setHoraires('24h/24');
    setGarde(false);
    setLat(userPosition ? userPosition.lat : LOME_CENTER.lat);
    setLng(userPosition ? userPosition.lng : LOME_CENTER.lng);
    setPiecePreview(null);
    setDevanturePreview(null);
    setPieceFile(null);
    setDevantureFile(null);
    setGpsFeedback(null);
    setErrorMsg(null);
  };

  const MAX_MEDIA_BYTES = 500 * 1024; // Max 500 Ko avant envoi

  const compressImageFileIfNeeded = async (file: File): Promise<File> => {
    if (!file.type.startsWith('image/') || file.size <= MAX_MEDIA_BYTES) {
      return file;
    }
    return new Promise((resolve) => {
      const img = new Image();
      const reader = new FileReader();
      reader.onload = (ev) => {
        img.src = ev.target?.result as string;
      };
      img.onload = async () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }

        const attemptEncode = (
          maxSide: number,
          quality: number
        ): Promise<Blob | null> =>
          new Promise((resBlob) => {
            let w = img.width;
            let h = img.height;
            if (w > maxSide || h > maxSide) {
              if (w > h) {
                h = Math.round((h * maxSide) / w);
                w = maxSide;
              } else {
                w = Math.round((w * maxSide) / h);
                h = maxSide;
              }
            }
            canvas.width = w;
            canvas.height = h;
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob((blob) => resBlob(blob), 'image/webp', quality);
          });

        let bestBlob: Blob | null = null;
        for (const maxSide of [960, 720, 560]) {
          for (const quality of [0.75, 0.58, 0.42, 0.28]) {
            const blob = await attemptEncode(maxSide, quality);
            if (blob) {
              bestBlob = blob;
              if (blob.size <= MAX_MEDIA_BYTES) {
                resolve(
                  new File([blob], file.name.replace(/\.[^.]+$/, '.webp'), {
                    type: 'image/webp',
                  })
                );
                return;
              }
            }
          }
        }

        if (bestBlob) {
          resolve(
            new File([bestBlob], file.name.replace(/\.[^.]+$/, '.webp'), {
              type: 'image/webp',
            })
          );
        } else {
          resolve(file);
        }
      };
      img.onerror = () => resolve(file);
      reader.readAsDataURL(file);
    });
  };

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void,
    fileSetter: (f: File | null) => void
  ) => {
    const file = e.target.files?.[0];
    if (file) {
      const validation = validateUploadedFile(file, 5 * 1024 * 1024);
      if (!validation.isValid) {
        setErrorMsg(validation.error || 'Fichier non valide.');
        return;
      }
      if (!file.type.startsWith('image/') && file.size > MAX_MEDIA_BYTES) {
        setErrorMsg('Le document joint ne doit pas dépasser 500 Ko.');
        return;
      }
      const preparedFile = await compressImageFileIfNeeded(file);
      if (preparedFile.size > MAX_MEDIA_BYTES) {
        setErrorMsg('Image trop volumineuse après compression (max 500 Ko).');
        return;
      }
      fileSetter(preparedFile);
      const reader = new FileReader();
      reader.onloadend = () => {
        setter(reader.result as string);
      };
      reader.readAsDataURL(preparedFile);
    }
  };

  const handleDetectGps = () => {
    if (!navigator.geolocation) {
      setGpsFeedback('Géolocalisation non prise en charge par votre navigateur.');
      return;
    }

    setGpsLoading(true);
    setGpsFeedback(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const detectedLat = Number(pos.coords.latitude.toFixed(6));
        const detectedLng = Number(pos.coords.longitude.toFixed(6));
        setLat(detectedLat);
        setLng(detectedLng);
        setGpsLoading(false);
        setGpsFeedback('Position récupérée');
      },
      (err) => {
        console.warn('GPS error in register form:', err);
        setGpsLoading(false);
        setGpsFeedback('Position GPS non accessible. Coordonnées de Lomé appliquées.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (isPending25kMode) {
      const currentToken = getRegistrationPaymentToken();
      if (!currentToken) {
        setErrorMsg(
          "Veuillez d'abord payer les 25.000 FCFA pour débloquer l'enregistrement."
        );
        return;
      }
      const normalizedEmail = stripHtml(emailPro).trim().toLowerCase();
      if (!normalizedEmail) {
        setErrorMsg('Email professionnel obligatoire.');
        return;
      }
      if (!validateEmail(normalizedEmail)) {
        setErrorMsg("Format d'email professionnel invalide.");
        return;
      }
      if (!numeroOrdre.trim()) {
        setErrorMsg(
          "Le Numéro d'agrément officiel de l'officine est obligatoire."
        );
        return;
      }
      if (!ifu.trim()) {
        setErrorMsg(
          "Le Numéro IFU (Identifiant Fiscal Unique Togo) est requis pour l'enregistrement officiel."
        );
        return;
      }
      if (motDePasse.trim().length < 6) {
        setErrorMsg('Le mot de passe doit comporter au moins 6 caractères.');
        return;
      }
      if (motDePasse.trim() !== confirmMotDePasse.trim()) {
        setErrorMsg('Les deux mots de passe ne correspondent pas.');
        return;
      }
    } else if (isSuperAdminMode) {
      if (emailPro.trim() && !validateEmail(emailPro.trim())) {
        setErrorMsg("Format d'email professionnel invalide.");
        return;
      }
      if (emailPro.trim() && motDePasse.trim().length < 6) {
        setErrorMsg(
          'Veuillez définir un mot de passe (min. 6 caractères) pour ce compte pharmacie.'
        );
        return;
      }
      if (motDePasse.trim() && !emailPro.trim()) {
        setErrorMsg(
          "Veuillez renseigner l'email professionnel associé au mot de passe."
        );
        return;
      }
      if (motDePasse.trim() && confirmMotDePasse && motDePasse !== confirmMotDePasse) {
        setErrorMsg('Les mots de passe ne correspondent pas.');
        return;
      }
    } else if (motDePasse.trim()) {
      if (motDePasse.trim().length < 6) {
        setErrorMsg('Le mot de passe doit comporter au moins 6 caractères.');
        return;
      }
      if (confirmMotDePasse && motDePasse !== confirmMotDePasse) {
        setErrorMsg('Les mots de passe ne correspondent pas.');
        return;
      }
    }

    if (!nom.trim()) {
      setErrorMsg("Veuillez renseigner le nom officiel de l'officine.");
      return;
    }
    if (!quartier.trim()) {
      setErrorMsg('Le champ Quartier est obligatoire.');
      return;
    }
    if (!adresse.trim()) {
      setErrorMsg("Veuillez renseigner l'adresse exacte de l'officine.");
      return;
    }
    if (!validatePhone(tel.trim())) {
      setErrorMsg('Numéro de téléphone invalide (au moins 8 chiffres requis).');
      return;
    }

    const numLat = Number(lat);
    const numLng = Number(lng);
    if (
      lat === '' ||
      lng === '' ||
      Number.isNaN(numLat) ||
      Number.isNaN(numLng) ||
      !validateCoordinates(numLat, numLng)
    ) {
      setErrorMsg(
        'Les coordonnées Latitude et Longitude sont obligatoires et doivent être valides.'
      );
      return;
    }

    setIsSubmitting(true);

    try {
      let resolvedPieceUrl = piecePreview || undefined;
      let resolvedPhotoUrl = devanturePreview || undefined;
      if (pieceFile && pieceFile.size <= MAX_MEDIA_BYTES) {
        try {
          resolvedPieceUrl = await uploadMediaToSupabase(pieceFile, 'images');
        } catch (uploadErr) {
          console.error('SUPABASE ERROR', uploadErr);
        }
      }
      if (devantureFile && devantureFile.size <= MAX_MEDIA_BYTES) {
        try {
          resolvedPhotoUrl = await uploadMediaToSupabase(devantureFile, 'images');
        } catch (uploadErr) {
          console.error('SUPABASE ERROR', uploadErr);
        }
      }

      if (isSuperAdminMode) {
        const created = await createPharmacySuperAdmin({
          nom: stripHtml(nom),
          phone: stripHtml(tel),
          quartier: stripHtml(quartier),
          adresse: stripHtml(adresse),
          horaires: stripHtml(horaires) || '24h/24',
          email_pro: emailPro.trim()
            ? stripHtml(emailPro).toLowerCase()
            : undefined,
          mot_de_passe: motDePasse.trim() || undefined,
          titulaire: titulaire.trim()
            ? stripHtml(titulaire)
            : 'Pharmacien Titulaire',
          ifu: ifu.trim() ? stripHtml(ifu) : undefined,
          numero_ordre: numeroOrdre.trim()
            ? stripHtml(numeroOrdre).toUpperCase()
            : undefined,
          piece_url: resolvedPieceUrl,
          photo_url: resolvedPhotoUrl,
          is_garde: garde,
          lat: numLat,
          lng: numLng,
        });
        resetForm();
        setIsSubmitting(false);
        onSuccess(created);
        onClose();
        return;
      }

      if (isPending25kMode) {
        const pending = await addPendingPharmacy({
          nom: stripHtml(nom),
          quartier: stripHtml(quartier),
          adresse: stripHtml(adresse),
          phone: stripHtml(tel),
          titulaire: stripHtml(titulaire) || 'Pharmacien Titulaire',
          ifu: stripHtml(ifu),
          numero_ordre: stripHtml(numeroOrdre).toUpperCase(),
          horaires: stripHtml(horaires) || '24h/24',
          is_garde: garde,
          piece_url: resolvedPieceUrl,
          photo_url: resolvedPhotoUrl,
          email_pro: stripHtml(emailPro).trim().toLowerCase(),
          mot_de_passe: motDePasse.trim(),
          lat: numLat,
          lng: numLng,
        });

        consumeRegistrationPaymentToken();

        const createdPharma: Pharmacie = {
          id: pending.id,
          nom: pending.nom,
          adresse: pending.adresse,
          quartier: pending.quartier,
          tel: pending.phone,
          phone: pending.phone,
          lat: pending.lat,
          lng: pending.lng,
          titulaire: pending.titulaire,
          numero_ordre: pending.numero_ordre,
          email_pro: pending.email_pro,
          piece_url: pending.piece_url,
          photo_url: pending.photo_url,
          horaires: pending.horaires || stripHtml(horaires) || '24h/24',
          plan: 'register',
          subscription_status: 'AFFICHAGE_SIMPLE',
          is_registered: true,
          is_online: garde,
          is_garde: garde,
          is_pending: true,
          is_active: false,
          is_verified: false,
          created_at: pending.created_at,
        };

        setIsSubmitting(false);
        onSuccess(createdPharma);
        if (variant === 'modal') onClose();
        return;
      }

      const createdPharma = await registerNewPharmacy({
        nom: stripHtml(nom),
        adresse: stripHtml(adresse),
        lat: numLat,
        lng: numLng,
        tel: stripHtml(tel),
        is_online: garde,
        horaires: stripHtml(horaires) || '24h/24',
        quartier: stripHtml(quartier) || 'Lomé',
        titulaire: stripHtml(titulaire) || 'Pharmacien Titulaire',
      });

      resetForm();
      setIsSubmitting(false);
      onSuccess(createdPharma);
      onClose();
    } catch (err: any) {
      console.error('SUPABASE ERROR', err);
      setIsSubmitting(false);
      if (isNetworkFetchError(err)) {
        setErrorMsg(
          'Impossible de joindre la base de données, vérifie ta connexion ou les variables Vercel'
        );
      } else {
        setErrorMsg(
          err?.message ||
            "Une erreur s'est produite lors de l'enregistrement de l'officine."
        );
      }
    }
  };

  const formBody = (
    <form onSubmit={handleSubmit} className="space-y-4 text-xs">
      {isPending25kMode && activeToken && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-emerald-300 font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Paiement 25.000 FCFA validé</span>
          </div>
          <span className="text-[10px] font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded-lg border border-slate-700">
            {activeToken.operator} • {activeToken.id.substring(0, 14)}...
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-red-950/70 border border-red-500/60 rounded-xl text-red-200 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 1. Identifiants de connexion */}
      <div className="p-4 bg-slate-800/40 rounded-2xl border border-slate-800 space-y-3">
        <h3 className="text-xs font-black uppercase text-emerald-400 tracking-wider flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" />
          Identifiants du compte pharmacien
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-300 font-bold mb-1">
              Email professionnel {isPending25kMode && <span className="text-red-400">*</span>}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
              <input
                type="email"
                required={isPending25kMode}
                placeholder="titulaire@pharmacie.tg"
                value={emailPro}
                onChange={(e) => setEmailPro(e.target.value)}
                className="w-full bg-slate-800 text-white pl-9 pr-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Mot de passe {isPending25kMode && <span className="text-red-400">*</span>}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required={isPending25kMode}
                  placeholder="Min. 6 caractères"
                  value={motDePasse}
                  onChange={(e) => setMotDePasse(e.target.value)}
                  className="w-full bg-slate-800 text-white pl-3 pr-10 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-gray-500 hover:text-gray-300 transition-colors p-1"
                  aria-label={
                    showPassword
                      ? 'Masquer le mot de passe'
                      : 'Afficher le mot de passe'
                  }
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Confirmer mot de passe {isPending25kMode && <span className="text-red-400">*</span>}
              </label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required={isPending25kMode || Boolean(motDePasse)}
                  placeholder="Répétez le mot de passe"
                  value={confirmMotDePasse}
                  onChange={(e) => setConfirmMotDePasse(e.target.value)}
                  className="w-full bg-slate-800 text-white pl-3 pr-10 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-gray-500 hover:text-gray-300 transition-colors p-1"
                  aria-label={
                    showConfirmPassword
                      ? 'Masquer le mot de passe'
                      : 'Afficher le mot de passe'
                  }
                >
                  {showConfirmPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Données Officine, IFU & Agrément */}
      <div className="p-4 bg-slate-800/40 rounded-2xl border border-slate-800 space-y-3">
        <h3 className="text-xs font-black uppercase text-blue-400 tracking-wider flex items-center gap-1.5">
          <Building className="w-3.5 h-3.5" />
          Informations Officine & Agréments Officiels
        </h3>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-300 font-bold mb-1">
              Nom officiel de la pharmacie <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              required
              placeholder="Ex: Grande Pharmacie de Dékon"
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              className="w-full bg-slate-800 text-white px-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* IFU Togo */}
            <div>
              <label className="block text-emerald-300 font-black mb-1 flex items-center gap-1">
                <Hash className="w-3.5 h-3.5 text-emerald-400" />
                Numéro IFU Togo {isPending25kMode && <span className="text-red-400">*</span>}
              </label>
              <input
                type="text"
                required={isPending25kMode}
                placeholder="Ex: 1000123456"
                value={ifu}
                onChange={(e) => setIfu(e.target.value)}
                className="w-full bg-slate-800 text-white font-mono px-3 py-2.5 rounded-xl border border-emerald-500/50 text-sm focus:border-emerald-400 focus:outline-none shadow-sm"
              />
              <span className="text-[10px] text-slate-400 mt-0.5 block">
                Identifiant Fiscal Unique de l&apos;officine
              </span>
            </div>

            {/* Numéro Agrément */}
            <div>
              <label className="block text-amber-300 font-black mb-1 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                Numéro d&apos;agrément officiel {isPending25kMode && <span className="text-red-400">*</span>}
              </label>
              <input
                type="text"
                required={isPending25kMode}
                placeholder="Ex: AGR-TOGO-0248"
                value={numeroOrdre}
                onChange={(e) => setNumeroOrdre(e.target.value)}
                className="w-full bg-slate-800 text-amber-300 font-mono font-bold px-3 py-2.5 rounded-xl border border-amber-500/60 text-sm focus:border-amber-400 focus:outline-none shadow-sm"
              />
              <span className="text-[10px] text-slate-400 mt-0.5 block">
                Agrément officiel d&apos;exploitation (Togo)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Nom du Pharmacien Titulaire {isPending25kMode && <span className="text-red-400">*</span>}
              </label>
              <input
                type="text"
                required={isPending25kMode}
                placeholder="Dr. ..."
                value={titulaire}
                onChange={(e) => setTitulaire(e.target.value)}
                className="w-full bg-slate-800 text-white px-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Téléphone WhatsApp officiel <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type="tel"
                  required
                  placeholder="+228 90 00 00 00"
                  value={tel}
                  onChange={(e) => setTel(e.target.value)}
                  className="w-full bg-slate-800 text-white pl-9 pr-3 py-2.5 rounded-xl border border-slate-700 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Quartier & Adresse */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Quartier <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Ex: Tokoin, Bè, Adidogomé..."
                value={quartier}
                onChange={(e) => setQuartier(e.target.value)}
                className="w-full bg-slate-800 text-white px-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Adresse exacte / Repère <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Boulevard, carrefour ou repère"
                value={adresse}
                onChange={(e) => setAdresse(e.target.value)}
                className="w-full bg-slate-800 text-white px-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Horaires & Garde (Oui/Non) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1.5">
              <label className="block text-slate-300 font-bold">
                Horaires d&apos;ouverture <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type="text"
                  required
                  placeholder="Ex: 24h/24 ou 08h00 - 22h00"
                  value={horaires}
                  onChange={(e) => setHoraires(e.target.value)}
                  className="w-full bg-slate-800 text-white pl-9 pr-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {['24h/24', '07h30 - 21h30', '08h00 - 20h00'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setHoraires(preset)}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 hover:text-white border border-slate-700 transition-colors cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-slate-300 font-bold">
                Statut de garde actuel
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setGarde(true)}
                  className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    garde
                      ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300 shadow-inner'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  <Moon
                    className={`w-4 h-4 ${
                      garde ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  />
                  <span>Oui (De garde)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setGarde(false)}
                  className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    !garde
                      ? 'bg-slate-700/60 border-slate-500 text-white shadow-inner'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  <Sun
                    className={`w-4 h-4 ${
                      !garde ? 'text-amber-400' : 'text-slate-500'
                    }`}
                  />
                  <span>Non</span>
                </button>
              </div>
            </div>
          </div>

          {/* Localisation GPS */}
          <div className="space-y-2 pt-2 border-t border-slate-800/80">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-blue-400" />
                Coordonnées GPS officielles <span className="text-red-400">*</span>
              </span>
              <button
                type="button"
                onClick={handleDetectGps}
                disabled={gpsLoading}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 disabled:opacity-50 text-xs font-bold transition-all cursor-pointer active:scale-95 self-start sm:self-auto"
                title="Remplir automatiquement Latitude et Longitude avec le GPS"
              >
                {gpsLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Détection...</span>
                  </>
                ) : (
                  <>
                    <MapPin className="w-3.5 h-3.5 text-blue-400" />
                    <span>📍 Ma position</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  Latitude <span className="text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="Ex: 6.1319"
                  value={lat}
                  onChange={(e) =>
                    setLat(e.target.value === '' ? '' : Number(e.target.value))
                  }
                  className="w-full bg-slate-800 text-white font-mono px-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">
                  Longitude <span className="text-red-400">*</span>
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="Ex: 1.2228"
                  value={lng}
                  onChange={(e) =>
                    setLng(e.target.value === '' ? '' : Number(e.target.value))
                  }
                  className="w-full bg-slate-800 text-white font-mono px-3 py-2.5 rounded-xl border border-slate-700 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {gpsFeedback && (
              <div className="text-[11px] text-emerald-300 font-medium flex items-center gap-1 mt-1">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                <span>{gpsFeedback}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Pièces justificatives & Photo */}
      <div className="p-4 bg-slate-800/40 rounded-2xl border border-slate-800 space-y-3">
        <h3 className="text-xs font-black uppercase text-amber-400 tracking-wider flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5" />
          Pièces justificatives (Sécurité & Agrément)
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-300 font-bold mb-1">
              Justificatif : Licence / Autorisation d&apos;exploitation
            </label>
            <label className="border-2 border-dashed border-slate-700 hover:border-slate-500 rounded-xl p-3 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors bg-slate-800/60 min-h-[75px]">
              <Upload className="w-4 h-4 text-amber-400" />
              <span className="text-[11px] text-slate-300 text-center">
                {piecePreview ? 'Document joint ✓' : 'Télécharger justificatif'}
              </span>
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={(e) => handleFileUpload(e, setPiecePreview, setPieceFile)}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <label className="block text-slate-300 font-bold mb-1">
              Photo de la devanture
            </label>
            <label className="border-2 border-dashed border-slate-700 hover:border-slate-500 rounded-xl p-3 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors bg-slate-800/60 min-h-[75px]">
              <Upload className="w-4 h-4 text-emerald-400" />
              <span className="text-[11px] text-slate-300 text-center">
                {devanturePreview ? 'Photo ajoutée ✓' : 'Télécharger photo devanture'}
              </span>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleFileUpload(e, setDevanturePreview, setDevantureFile)}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </div>

      {isPending25kMode && (
        <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-300 flex items-start gap-2">
          <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            <strong>Contrôle de vérification :</strong> Votre compte sera
            vérifié par l&apos;administration EFA GARDE sous 24h avant activation
            de votre accès au tableau de bord.
          </span>
        </div>
      )}

      {/* Submit */}
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full min-h-[50px] py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm shadow-xl shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-95 disabled:opacity-60"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>
              {isSuperAdminMode
                ? 'Création officielle en cours...'
                : 'Envoi du dossier officiel...'}
            </span>
          </>
        ) : (
          <>
            <ShieldCheck className="w-5 h-5" />
            <span>
              {isSuperAdminMode
                ? 'Enregistrer et activer la pharmacie'
                : isPending25kMode
                ? 'Soumettre mon inscription officielle'
                : 'Enregistrer mon officine'}
            </span>
          </>
        )}
      </button>
    </form>
  );

  if (variant === 'embedded') {
    return formBody;
  }

  return (
    <div className="fixed inset-0 z-[1500] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700/80 rounded-3xl max-w-2xl w-full p-5 sm:p-7 shadow-2xl relative my-auto max-h-[92vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Close Button */}
        <button
          onClick={onClose}
          type="button"
          className="absolute top-5 right-5 text-slate-400 hover:text-white p-2 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="mb-5 space-y-1 pr-8">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            <PlusCircle className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              {isSuperAdminMode
                ? 'Enregistrement Officine Complet'
                : 'Nouvelle Officine'}
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
            {isSuperAdminMode
              ? '➕ Ajouter une pharmacie (Formulaire complet)'
              : '➕ Enregistrer ma pharmacie'}
          </h2>
          <p className="text-xs text-slate-400">
            {isSuperAdminMode
              ? "Création directe avec UUID unique en mode AFFICHAGE SIMPLE (badge gris en bas de liste, prête pour la carte et la connexion)."
              : 'Renseignez les coordonnées et agréments officiels de votre officine sur le réseau EFA GARDE Lomé.'}
          </p>
        </div>

        {formBody}
      </div>
    </div>
  );
};
