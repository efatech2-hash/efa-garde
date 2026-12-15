import React, { useState, useEffect } from 'react';
import {
  Pharmacie,
  Signalement,
  Message,
  DemandeAbonnement,
  PharmaciePending,
  Pub,
  PubPosition,
  Client,
} from '../types';
import {
  loadPharmacies,
  savePharmacies,
  subscribeToStore,
  getSupabaseClient,
  fetchPharmacies,
  activateSubscriptionInDB,
  loadSignalements,
  updateSignalementStatus,
  loadMessages,
  unblockConversation,
  fetchClientsCount,
  loadDemandesAbonnement,
  fetchDemandesAbonnement,
  validateSubscriptionPaymentAndGenerateCode,
  rejectSubscriptionPayment,
  loadPendingPharmacies,
  fetchPendingPharmacies,
  fetchClients,
  getClientDisplayName,
  approvePharmacySuperAdmin,
  rejectPharmacySuperAdmin,
  fetchConversations,
  fetchMessages,
  getOrCreateSuperAdminConversation,
  addMessage,
  markConversationAsRead,
  SUPER_ADMIN_UUID,
  loadPubs,
  fetchPublicites,
  createPublicite,
  updatePublicite,
  deletePublicite,
  getPubStatus,
  getTodayDateStr,
  uploadMediaToSupabase,
  setPharmacySubscriptionStatusSuperAdmin,
  isPharmacyChatSubscriptionActive,
  mutatePharmacyViaAdminApiDetailed,
  formatSupabaseErrorDetails,
} from '../services/store';
import {
  fetchAuditLogs,
  AuditLogEntry,
} from '../services/auditService';
import { getSafeNextRouteFromLocation } from '../utils/security';
import {
  parseAndValidateAdminJwtStructure,
  verifyAdminTokenWithServer,
} from '../lib/adminAuth';
import { Logo } from '../components/Logo';
import { ActivateSubscriptionModal } from '../components/ActivateSubscriptionModal';
import {
  ShieldCheck,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  Calendar,
  AlertTriangle,
  LogOut,
  ArrowLeft,
  Building2,
  Mail,
  MapPin,
  RefreshCw,
  Phone,
  Check,
  Power,
  ChevronRight,
  Filter,
  Eye,
  EyeOff,
  ShieldAlert,
  MessageSquare,
  Ban,
  Unlock,
  X,
  CreditCard,
  KeyRound,
  BellRing,
  UserCheck,
  Trash2,
  Send,
  Megaphone,
  Plus,
  Edit3,
  ExternalLink,
  Upload,
  Image as ImageIcon,
  Settings,
  Copy,
  Printer,
  QrCode,
  Lock,
  History,
} from 'lucide-react';

const SUPER_ADMIN_TOKEN_KEY = 'super_admin_token';

interface SuperAdminPageProps {
  onBackToMap: () => void;
  onNavigateToLogin: () => void;
}

export const SuperAdminPage: React.FC<SuperAdminPageProps> = ({
  onBackToMap,
  onNavigateToLogin,
}) => {
  // Authentication State : Gérée de façon 100% autonome via super_admin_token vérifié côté serveur
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return parseAndValidateAdminJwtStructure(
      localStorage.getItem(SUPER_ADMIN_TOKEN_KEY)
    );
  });

  useEffect(() => {
    const token = localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
    if (!token || !isAuthenticated) return;
    let active = true;
    verifyAdminTokenWithServer(token).then((res) => {
      if (active && res.unauthorized) {
        localStorage.removeItem(SUPER_ADMIN_TOKEN_KEY);
        localStorage.removeItem('is_super_admin');
        setIsAuthenticated(false);
      }
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  // Login Gate inputs (if not already authenticated)
  const [gateEmail, setGateEmail] = useState('');
  const [gatePassword, setGatePassword] = useState('');
  const [showGatePassword, setShowGatePassword] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [isGateSubmitting, setIsGateSubmitting] = useState(false);
  const [gateLockUntilMs, setGateLockUntilMs] = useState<number | null>(null);
  const [gateNowMs, setGateNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!gateLockUntilMs) return;
    const tick = () => {
      const now = Date.now();
      if (now >= gateLockUntilMs) {
        setGateLockUntilMs(null);
        setGateError((prev) =>
          prev && prev.includes('Trop de tentatives') ? null : prev
        );
        return;
      }
      setGateNowMs(now);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [gateLockUntilMs]);

  const isGateLocked = Boolean(gateLockUntilMs && gateLockUntilMs > gateNowMs);
  const gateRemainingMinutes = isGateLocked
    ? Math.max(1, Math.ceil((gateLockUntilMs! - gateNowMs) / 60000))
    : 0;

  // Étape 2 Login Super Admin (2FA Google Authenticator / Code de secours)
  const [twoFactorChallengeToken, setTwoFactorChallengeToken] = useState<string | null>(null);
  const [twoFactorInputCode, setTwoFactorInputCode] = useState('');
  const [useBackupCodeMode, setUseBackupCodeMode] = useState(false);

  // Paramètres Super Admin > Sécurité (2FA TOTP)
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [remainingBackupCodesCount, setRemainingBackupCodesCount] = useState(0);
  const [twoFactorStatusLoading, setTwoFactorStatusLoading] = useState(false);
  const [twoFactorSetupData, setTwoFactorSetupData] = useState<{
    qrCodeDataUrl: string;
    manualSecret: string;
    issuer: string;
    account: string;
  } | null>(null);
  const [twoFactorConfirmCode, setTwoFactorConfirmCode] = useState('');
  const [twoFactorSetupLoading, setTwoFactorSetupLoading] = useState(false);
  const [twoFactorConfirmLoading, setTwoFactorConfirmLoading] = useState(false);
  const [twoFactorActionError, setTwoFactorActionError] = useState<string | null>(null);
  const [newlyGeneratedBackupCodes, setNewlyGeneratedBackupCodes] = useState<string[] | null>(null);
  const [isDisableModalOpen, setIsDisableModalOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disableLoading, setDisableLoading] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);
  const [copiedManualSecret, setCopiedManualSecret] = useState(false);
  const [copiedBackupCodes, setCopiedBackupCodes] = useState(false);

  // Navigation Onglets Super Admin ('souscriptions' | 'abonnements' | 'pharmacies' | 'messages' | 'signalements' | 'publicites' | 'parametres' | 'audit')
  const [activeTab, setActiveTab] = useState<'souscriptions' | 'abonnements' | 'pharmacies' | 'messages' | 'signalements' | 'publicites' | 'parametres' | 'audit'>('pharmacies');

  // Logs d'audit immuables (Lecture seule)
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');
  const [auditEmailFilter, setAuditEmailFilter] = useState<string>('');
  const [auditSearchFilter, setAuditSearchFilter] = useState<string>('');
  const [auditFromDate, setAuditFromDate] = useState<string>('');
  const [auditToDate, setAuditToDate] = useState<string>('');

  // Messagerie Super Admin <-> Pharmacies
  const [selectedChatPharma, setSelectedChatPharma] = useState<Pharmacie | null>(null);
  const [adminChatMessages, setAdminChatMessages] = useState<Message[]>([]);
  const [adminMsgText, setAdminMsgText] = useState('');

  // Demandes de paiement 25.000 FCFA & codes 4 chiffres
  const [demandesAbonnement, setDemandesAbonnement] = useState<DemandeAbonnement[]>(() => loadDemandesAbonnement());

  // Pharmacies enregistrées en attente de validation ("Quelqu'un a souscrit")
  const [pendingPharmacies, setPendingPharmacies] = useState<PharmaciePending[]>(() => loadPendingPharmacies());
  const [approvingPendingId, setApprovingPendingId] = useState<string | null>(null);

  // Codes 4 chiffres récemment générés
  const [generatedCodes, setGeneratedCodes] = useState<Record<string, string>>({});

  // Pharmacy Data
  const [pharmacies, setPharmacies] = useState<Pharmacie[]>(() => loadPharmacies());
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedPharmaForModal, setSelectedPharmaForModal] = useState<Pharmacie | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Signalements & Modération Data
  const [signalements, setSignalements] = useState<Signalement[]>(() => loadSignalements());
  const [signalementFilter, setSignalementFilter] = useState<'all' | 'pending' | 'resolved' | 'ignored' | 'banned'>('pending');
  const [inspectConvoModal, setInspectConvoModal] = useState<{
    conversationId: string;
    messages: Message[];
    signalement: Signalement;
  } | null>(null);

  // Publicités Automatique State
  const [pubs, setPubs] = useState<Pub[]>(() => loadPubs());
  const [isPubModalOpen, setIsPubModalOpen] = useState(false);
  const [editingPub, setEditingPub] = useState<Pub | null>(null);
  const [pubTitre, setPubTitre] = useState('');
  const [pubEntreprise, setPubEntreprise] = useState('');
  const [pubImageUrl, setPubImageUrl] = useState('');
  const [pubLien, setPubLien] = useState('');
  const [pubDateDebut, setPubDateDebut] = useState(() => getTodayDateStr());
  const [pubDateFin, setPubDateFin] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [pubPosition, setPubPosition] = useState<PubPosition>('espace_pub');
  const [pubActif, setPubActif] = useState(true);
  const [pubNoteTarif, setPubNoteTarif] = useState('');
  const [pubUploadingImage, setPubUploadingImage] = useState(false);
  const [pubSaving, setPubSaving] = useState(false);
  const [pubFormError, setPubFormError] = useState<string | null>(null);
  const [confirmDeletePubId, setConfirmDeletePubId] = useState<string | null>(null);

  const refreshSignalements = async () => {
    try {
      const client = getSupabaseClient();
      if (client) {
        const { data } = await client
          .from('signalements')
          .select('*')
          .order('created_at', { ascending: false });
        if (data && data.length > 0) {
          setSignalements(data);
          return;
        }
      }
    } catch {}
    setSignalements(loadSignalements());
  };

  const [clientsCount, setClientsCount] = useState<number>(0);
  const [clientsList, setClientsList] = useState<Client[]>([]);
  const [isClientsModalOpen, setIsClientsModalOpen] = useState(false);

  const refreshClientsCount = async () => {
    try {
      const list = await fetchClients().catch(() => []);
      if (Array.isArray(list)) {
        setClientsList(list);
      }
      const c = await fetchClientsCount();
      setClientsCount(Math.max(c, Array.isArray(list) ? list.length : 0));
    } catch {}
  };

  const refreshDemandes = async () => {
    try {
      const d = await fetchDemandesAbonnement();
      setDemandesAbonnement(d);
    } catch {}
  };

  const refreshPending = async () => {
    try {
      const p = await fetchPendingPharmacies();
      setPendingPharmacies(p.filter((item) => item.status === 'pending'));
    } catch {
      setPendingPharmacies(loadPendingPharmacies());
    }
  };

  const refreshPubs = async () => {
    try {
      const list = await fetchPublicites();
      setPubs(list);
    } catch {
      setPubs(loadPubs());
    }
  };

  // Listen to store updates
  useEffect(() => {
    const unsub = subscribeToStore(() => {
      setPharmacies(loadPharmacies());
      setPubs(loadPubs());
      refreshSignalements();
      refreshClientsCount();
      refreshDemandes();
      setPendingPharmacies(loadPendingPharmacies());
      if (selectedChatPharma) {
        const conv = getOrCreateSuperAdminConversation(selectedChatPharma.id);
        setAdminChatMessages(loadMessages(conv.id));
      }
    });
    fetchPharmacies().then((data) => setPharmacies(data)).catch(() => {});
    refreshPubs();
    refreshSignalements();
    refreshClientsCount();
    refreshDemandes();
    refreshPending();
    return () => unsub();
  }, [selectedChatPharma?.id]);

  // Synchronisation messagerie Super Admin <-> Pharmacie
  useEffect(() => {
    if (activeTab !== 'messages') return;
    const targetPharma = selectedChatPharma || pharmacies[0] || null;
    if (!targetPharma) return;
    if (!selectedChatPharma) {
      setSelectedChatPharma(targetPharma);
    }
    const conv = getOrCreateSuperAdminConversation(targetPharma.id);
    markConversationAsRead(conv.id, 'admin', SUPER_ADMIN_UUID);
    setAdminChatMessages(loadMessages(conv.id));
    fetchConversations().catch(() => {});
    fetchMessages(conv.id)
      .then((msgs) => setAdminChatMessages(msgs))
      .catch(() => {});

    const poll = setInterval(() => {
      fetchMessages(conv.id)
        .then((msgs) => setAdminChatMessages(msgs))
        .catch(() => {});
    }, 5000);

    return () => clearInterval(poll);
  }, [activeTab, selectedChatPharma?.id, pharmacies.length]);

  const handleSendAdminMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = adminMsgText.trim();
    if (!clean || !selectedChatPharma) return;
    const conv = getOrCreateSuperAdminConversation(selectedChatPharma.id);
    addMessage(conv.id, 'admin', clean, {
      senderId: SUPER_ADMIN_UUID,
      receiverId: selectedChatPharma.id,
      senderType: 'admin',
    });
    setAdminMsgText('');
    setAdminChatMessages(loadMessages(conv.id));
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleForceUnblock = (s: Signalement) => {
    updateSignalementStatus(s.id, 'resolved', s.conversation_id);
    refreshSignalements();
    showToast(`🔓 Conversation débloquée et signalement résolu`);
  };

  const handleBan = (s: Signalement) => {
    updateSignalementStatus(s.id, 'banned');
    refreshSignalements();
    showToast(`🚫 Utilisateur banni et bloqué`);
  };

  const handleIgnore = (s: Signalement) => {
    updateSignalementStatus(s.id, 'ignored');
    refreshSignalements();
    showToast(`Signalement classé sans suite`);
  };

  const handleInspectConvo = (s: Signalement) => {
    const msgs = loadMessages(s.conversation_id);
    setInspectConvoModal({
      conversationId: s.conversation_id,
      messages: msgs,
      signalement: s,
    });
  };

  const syncSupabaseAdminSession = async (email: string, password: string) => {
    try {
      const sb = getSupabaseClient();
      if (!sb) return;
      const { error } = await sb.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        await sb.auth.signUp({ email, password }).catch(() => {});
      }
    } catch {
      // Silencieux : ne bloque pas la connexion Gate si Supabase Auth non configuré
    }
  };

  const fetchTwoFactorStatus = async () => {
    const token = localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
    if (!token) return;
    setTwoFactorStatusLoading(true);
    try {
      const res = await fetch('/api/admin/2fa', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setTwoFactorEnabled(Boolean(data.twoFactorEnabled));
        setRemainingBackupCodesCount(Number(data.remainingBackupCodesCount || 0));
      }
    } catch {
      // Silencieux en mode hors-ligne
    } finally {
      setTwoFactorStatusLoading(false);
    }
  };

  const refreshAuditLogs = async (overrides?: {
    action?: string;
    actorEmail?: string;
    search?: string;
    from?: string;
    to?: string;
  }) => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const actionVal = overrides?.action ?? auditActionFilter;
      const emailVal = overrides?.actorEmail ?? auditEmailFilter;
      const searchVal = overrides?.search ?? auditSearchFilter;
      const fromVal = overrides?.from ?? auditFromDate;
      const toVal = overrides?.to ?? auditToDate;
      const res = await fetchAuditLogs({
        action: actionVal !== 'ALL' ? actionVal : undefined,
        actor_email: emailVal.trim() || undefined,
        search: searchVal.trim() || undefined,
        from: fromVal ? `${fromVal}T00:00:00.000Z` : undefined,
        to: toVal ? `${toVal}T23:59:59.999Z` : undefined,
        limit: 150,
      });
      if (!res.ok) {
        setAuditError(res.error || "Impossible de charger les logs d'audit.");
      } else {
        setAuditLogs(res.logs);
      }
    } catch {
      setAuditError("Erreur réseau lors du chargement des logs d'audit.");
    } finally {
      setAuditLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      fetchTwoFactorStatus();
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && activeTab === 'audit') {
      refreshAuditLogs();
    }
  }, [isAuthenticated, activeTab]);

  const handleStartTwoFactorSetup = async () => {
    const token = localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
    if (!token || twoFactorSetupLoading) return;
    setTwoFactorActionError(null);
    setNewlyGeneratedBackupCodes(null);
    setTwoFactorConfirmCode('');
    setTwoFactorSetupLoading(true);
    try {
      const res = await fetch('/api/admin/2fa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'setup' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.qrCodeDataUrl || !data?.manualSecret) {
        setTwoFactorActionError(
          data?.error || 'Impossible de démarrer la configuration 2FA.'
        );
        return;
      }
      setTwoFactorSetupData({
        qrCodeDataUrl: String(data.qrCodeDataUrl),
        manualSecret: String(data.manualSecret),
        issuer: String(data.issuer || 'EFA GARDE'),
        account: String(data.account || ''),
      });
    } catch {
      setTwoFactorActionError("Impossible de joindre le serveur 2FA.");
    } finally {
      setTwoFactorSetupLoading(false);
    }
  };

  const handleConfirmTwoFactorSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
    if (!token || twoFactorConfirmLoading) return;
    setTwoFactorActionError(null);
    setTwoFactorConfirmLoading(true);
    try {
      const res = await fetch('/api/admin/2fa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'confirm',
          code: twoFactorConfirmCode.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.twoFactorEnabled) {
        setTwoFactorActionError(
          data?.error || 'Code à 6 chiffres invalide.'
        );
        return;
      }
      setTwoFactorSetupData(null);
      setTwoFactorConfirmCode('');
      setTwoFactorEnabled(true);
      setRemainingBackupCodesCount(Number(data?.remainingBackupCodesCount || 8));
      setNewlyGeneratedBackupCodes(
        Array.isArray(data?.backupCodes) ? data.backupCodes : []
      );
      showToast('Double authentification 2FA activée');
    } catch {
      setTwoFactorActionError("Impossible de joindre le serveur 2FA.");
    } finally {
      setTwoFactorConfirmLoading(false);
    }
  };

  const handleDisableTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
    if (!token || disableLoading) return;
    setDisableError(null);
    setDisableLoading(true);
    try {
      const res = await fetch('/api/admin/2fa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'disable',
          password: disablePassword.trim(),
          code: disableCode.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDisableError(
          data?.error || 'Mot de passe ou code 2FA actuel invalide.'
        );
        return;
      }
      setTwoFactorEnabled(false);
      setRemainingBackupCodesCount(0);
      setTwoFactorSetupData(null);
      setNewlyGeneratedBackupCodes(null);
      setDisablePassword('');
      setDisableCode('');
      setIsDisableModalOpen(false);
      showToast('Double authentification 2FA désactivée');
    } catch {
      setDisableError("Impossible de joindre le serveur 2FA.");
    } finally {
      setDisableLoading(false);
    }
  };

  const handleCopyText = async (text: string, type: 'secret' | 'codes') => {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'secret') {
        setCopiedManualSecret(true);
        setTimeout(() => setCopiedManualSecret(false), 2500);
      } else {
        setCopiedBackupCodes(true);
        setTimeout(() => setCopiedBackupCodes(false), 2500);
      }
    } catch {
      // Clipboard indisponible
    }
  };

  const handleGateLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGateSubmitting) return;
    setGateError(null);

    const cleanE = gateEmail.trim().toLowerCase();
    const cleanP = gatePassword.trim();

    setIsGateSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanE, password: cleanP }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        if (data?.requires2FA && data?.challengeToken) {
          setGateLockUntilMs(null);
          setGateError(null);
          setTwoFactorChallengeToken(String(data.challengeToken));
          setTwoFactorInputCode('');
          setUseBackupCodeMode(false);
          return;
        }

        const token = data?.super_admin_token || data?.token;
        if (!token || !parseAndValidateAdminJwtStructure(token)) {
          setGateError('Jeton d’authentification invalide reçu du serveur.');
          return;
        }
        setGateLockUntilMs(null);
        setTwoFactorChallengeToken(null);
        localStorage.setItem(SUPER_ADMIN_TOKEN_KEY, token);
        localStorage.setItem('is_super_admin', 'true');
        await syncSupabaseAdminSession(cleanE, cleanP);
        refreshPubs();
        setIsAuthenticated(true);
        showToast('Connexion Super Admin réussie');
        window.location.hash = getSafeNextRouteFromLocation('/map') || '/efa-admin';
        return;
      }

      if (res.status === 429 || data?.locked) {
        const parsedUntil = data?.lockedUntil
          ? new Date(data.lockedUntil).getTime()
          : NaN;
        const retrySecs = Number(data?.retryAfterSeconds || 300);
        const lockMs = Number.isFinite(parsedUntil)
          ? parsedUntil
          : Date.now() + Math.max(1, retrySecs) * 1000;
        setGateLockUntilMs(lockMs);
        setGateNowMs(Date.now());
        setGateError(null);
        return;
      }

      setGateLockUntilMs(null);
      setGateError(
        data?.error ||
          'Email ou mot de passe Super Admin invalide. Accès strictement réservé.'
      );
    } catch {
      setGateError(
        "Impossible de joindre le serveur d'authentification Super Admin."
      );
    } finally {
      setIsGateSubmitting(false);
    }
  };

  const handleGateTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGateSubmitting || !twoFactorChallengeToken) return;
    setGateError(null);

    const cleanE = gateEmail.trim().toLowerCase();
    const cleanP = gatePassword.trim();

    setIsGateSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeToken: twoFactorChallengeToken,
          ...(useBackupCodeMode
            ? { useBackupCode: true, backupCode: twoFactorInputCode.trim() }
            : { totpCode: twoFactorInputCode.trim() }),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        const token = data?.super_admin_token || data?.token;
        if (!token || !parseAndValidateAdminJwtStructure(token)) {
          setGateError('Jeton d’authentification invalide reçu du serveur.');
          return;
        }
        setGateLockUntilMs(null);
        setTwoFactorChallengeToken(null);
        setTwoFactorInputCode('');
        setUseBackupCodeMode(false);
        setGatePassword('');
        localStorage.setItem(SUPER_ADMIN_TOKEN_KEY, token);
        localStorage.setItem('is_super_admin', 'true');
        await syncSupabaseAdminSession(cleanE, cleanP);
        refreshPubs();
        setIsAuthenticated(true);
        showToast(
          data?.usedBackupCode
            ? 'Connexion réussie avec un code de secours (usage unique)'
            : 'Connexion Super Admin réussie'
        );
        window.location.hash = getSafeNextRouteFromLocation('/map') || '/efa-admin';
        return;
      }

      if (data?.challengeExpired) {
        setTwoFactorChallengeToken(null);
        setTwoFactorInputCode('');
        setUseBackupCodeMode(false);
        setGateLockUntilMs(null);
        setGateError(
          data?.error || 'Session de vérification expirée. Veuillez vous reconnecter.'
        );
        return;
      }

      if (res.status === 429 || data?.locked) {
        const parsedUntil = data?.lockedUntil
          ? new Date(data.lockedUntil).getTime()
          : NaN;
        const retrySecs = Number(data?.retryAfterSeconds || 300);
        const lockMs = Number.isFinite(parsedUntil)
          ? parsedUntil
          : Date.now() + Math.max(1, retrySecs) * 1000;
        setGateLockUntilMs(lockMs);
        setGateNowMs(Date.now());
        setGateError(null);
        return;
      }

      setGateLockUntilMs(null);
      setGateError(
        data?.error || 'Code de vérification invalide.'
      );
    } catch {
      setGateError(
        "Impossible de joindre le serveur d'authentification Super Admin."
      );
    } finally {
      setIsGateSubmitting(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem(SUPER_ADMIN_TOKEN_KEY);
    localStorage.removeItem('is_super_admin');
    setTwoFactorChallengeToken(null);
    setTwoFactorInputCode('');
    setUseBackupCodeMode(false);
    setTwoFactorSetupData(null);
    setNewlyGeneratedBackupCodes(null);
    setDisablePassword('');
    setDisableCode('');
    setGatePassword('');
    const sb = getSupabaseClient();
    if (sb) {
      sb.auth.signOut().catch(() => {});
    }
    setIsAuthenticated(false);
    onNavigateToLogin();
  };

  // Actions Gestion Publicités Automatique
  const getDefaultEndDate = (days = 30) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const openAddPubModal = () => {
    setEditingPub(null);
    setPubTitre('');
    setPubEntreprise('');
    setPubImageUrl('');
    setPubLien('');
    setPubDateDebut(getTodayDateStr());
    setPubDateFin(getDefaultEndDate(30));
    setPubPosition('espace_pub');
    setPubActif(true);
    setPubNoteTarif('');
    setPubFormError(null);
    setIsPubModalOpen(true);
  };

  const openEditPubModal = (pub: Pub) => {
    setEditingPub(pub);
    setPubTitre(pub.titre || '');
    setPubEntreprise(pub.entreprise || '');
    setPubImageUrl(pub.image_url || pub.image || '');
    setPubLien(pub.lien || '');
    setPubDateDebut((pub.date_debut || getTodayDateStr()).slice(0, 10));
    setPubDateFin((pub.date_fin || getDefaultEndDate(30)).slice(0, 10));
    setPubPosition(pub.position || 'espace_pub');
    setPubActif(pub.actif !== false);
    setPubNoteTarif(pub.note_tarif || '');
    setPubFormError(null);
    setIsPubModalOpen(true);
  };

  const handleExtendPubDays = (days: number) => {
    const baseStr = pubDateFin || getTodayDateStr();
    const todayStr = getTodayDateStr();
    const baseDate =
      baseStr >= todayStr
        ? new Date(`${baseStr}T12:00:00`)
        : new Date(`${todayStr}T12:00:00`);
    baseDate.setDate(baseDate.getDate() + days);
    const nextStr = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}-${String(baseDate.getDate()).padStart(2, '0')}`;
    setPubDateFin(nextStr);
  };

  const handlePubImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPubFormError(null);
    setPubUploadingImage(true);
    try {
      const uploadedUrl = await uploadMediaToSupabase(file, 'images');
      setPubImageUrl(uploadedUrl);
      showToast('🖼️ Image publicitaire chargée');
    } catch (err: any) {
      setPubFormError(err?.message || "Erreur lors de l'envoi de l'image");
    } finally {
      setPubUploadingImage(false);
    }
  };

  const handleSavePub = async (e: React.FormEvent) => {
    e.preventDefault();
    setPubFormError(null);

    if (!pubTitre.trim()) {
      setPubFormError('Le titre de la publicité est requis.');
      return;
    }
    if (!pubDateDebut || !pubDateFin) {
      setPubFormError('Les dates de début et de fin sont obligatoires.');
      return;
    }
    if (pubDateFin < pubDateDebut) {
      setPubFormError('La date de fin doit être postérieure ou égale à la date de début.');
      return;
    }

    const rawLink = pubLien.trim();
    if (rawLink && /^javascript:/i.test(rawLink)) {
      setPubFormError('Lien invalide.');
      return;
    }
    const normalizedLink =
      rawLink && !/^https?:\/\//i.test(rawLink) ? `https://${rawLink}` : rawLink;

    setPubSaving(true);
    try {
      const payload = {
        titre: pubTitre.trim(),
        entreprise: pubEntreprise.trim(),
        image_url: pubImageUrl.trim(),
        lien: normalizedLink,
        date_debut: pubDateDebut.slice(0, 10),
        date_fin: pubDateFin.slice(0, 10),
        actif: pubActif,
        position: pubPosition,
        note_tarif: pubNoteTarif.trim(),
      };

      const res = editingPub
        ? await updatePublicite(editingPub.id, payload)
        : await createPublicite(payload);

      if (!res.ok) {
        const msg = res.error || 'Erreur Supabase lors de la sauvegarde';
        setPubFormError(
          msg.toLowerCase().includes('row-level security')
            ? `${msg}. Reconnectez-vous au Super Admin ou vérifiez que le compte administrateur existe dans Supabase Authentication > Users.`
            : msg
        );
        return;
      }

      await refreshPubs();
      setIsPubModalOpen(false);
      setEditingPub(null);
      showToast(
        editingPub
          ? `✅ Publicité "${payload.titre}" mise à jour (fin : ${payload.date_fin})`
          : `✅ Publicité "${payload.titre}" ajoutée et planifiée`
      );
    } finally {
      setPubSaving(false);
    }
  };

  const handleTogglePubActif = async (pub: Pub) => {
    const nextState = !pub.actif;
    const res = await updatePublicite(pub.id, { actif: nextState });
    if (!res.ok) {
      showToast(`⚠️ Erreur : ${res.error || 'Impossible de modifier le statut'}`);
      return;
    }
    await refreshPubs();
    showToast(
      nextState
        ? `✅ Publicité "${pub.titre}" activée`
        : `⏸️ Publicité "${pub.titre}" désactivée`
    );
  };

  const handleDeletePub = async (pub: Pub) => {
    const res = await deletePublicite(pub.id);
    setConfirmDeletePubId(null);
    if (!res.ok) {
      showToast(`⚠️ Erreur suppression : ${res.error || 'Échec'}`);
      return;
    }
    await refreshPubs();
    showToast(`🗑️ Publicité "${pub.titre}" supprimée`);
  };

  // Action : Valider Paiement & Activer pharmacie + Générer code 4 chiffres
  const handleValidatePaymentAndGenerateCode = async (demande: DemandeAbonnement) => {
    const res = await validateSubscriptionPaymentAndGenerateCode(
      demande.id,
      undefined,
      demande
    );
    setGeneratedCodes((prev) => ({ ...prev, [demande.id]: res.code }));
    await Promise.all([refreshDemandes(), fetchPharmacies()]);
    setPharmacies(loadPharmacies());
    if (!res.ok) {
      console.error('[SuperAdmin] Erreur validation abonnement:', res.error);
      showToast(`⚠️ Erreur Supabase : ${res.error || 'Échec mise à jour'}`);
    } else {
      showToast(`✅ Activé ! "${demande.nom_pharmacie}" (Code : ${res.code})`);
    }
  };

  // Action : Refuser une demande d'abonnement
  const handleRejectPayment = async (demande: DemandeAbonnement) => {
    await rejectSubscriptionPayment(demande.id);
    await refreshDemandes();
    showToast(`❌ Abonnement refusé pour "${demande.nom_pharmacie}"`);
  };

  // Action : Valider l'inscription d'une pharmacie soumise ("Quelqu'un a souscrit")
  // -> Seulement après cette validation, la pharmacie devient visible sur l'application publique !
  const handleApprovePharmacy = async (pendingId: string) => {
    if (approvingPendingId) return;
    setApprovingPendingId(pendingId);
    try {
      const success = await approvePharmacySuperAdmin(pendingId);
      if (success) {
        setPendingPharmacies((prev) => prev.filter((item) => item.id !== pendingId));
        await fetchPharmacies();
        setPharmacies(loadPharmacies());
        await refreshPending();
        showToast(`🎉 Pharmacie validée avec succès ! Elle est désormais visible sur l'application.`);
      } else {
        showToast(`⚠️ Erreur lors de la validation dans Supabase. Vérifiez les logs console.`);
      }
    } finally {
      setApprovingPendingId(null);
    }
  };

  // Action : Refuser la souscription d'une pharmacie
  const handleRejectPharmacy = async (pendingId: string) => {
    await rejectPharmacySuperAdmin(pendingId);
    setPendingPharmacies((prev) => prev.filter((item) => item.id !== pendingId));
    await refreshPending();
    showToast(`Demande de souscription refusée.`);
  };

  // 1. Action: BOUTON PLAN STAR MENSUEL (15.000F) : couleur jaune bg-yellow-500
  // Au clic : subscription_plan='premium', subscription_status='ACTIVE', subscription_start_at=NOW(), subscription_end_at=NOW() + 30 days
  const handleActivatePopulaireMensuel = async (p: Pharmacie) => {
    try {
      const updated = await activateSubscriptionInDB(p.id, { planType: 'premium_15k' });
      if (!updated) {
        showToast(`⚠️ Erreur Supabase lors de l'activation PLAN STAR MENSUEL pour "${p.nom}".`);
        return;
      }
      await fetchPharmacies();
      setPharmacies(loadPharmacies());
      showToast(`⭐ "${p.nom}" activée en PLAN STAR MENSUEL (15.000F) pour 30 jours en DB !`);
    } catch (err: any) {
      console.error('[SuperAdmin] Erreur activation PLAN STAR MENSUEL:', {
        pharmacyId: p.id,
        nom: p.nom,
        error: err,
      });
      showToast(
        `⚠️ Activation PLAN STAR MENSUEL impossible pour "${p.nom}" : ${err?.message || 'Erreur inconnue'}`
      );
    }
  };

  // 2. Action: BOUTON PLAN STAR ANNUEL (140.000F) : couleur jaune dégradé bg-gradient-to-r from-yellow-400 to-yellow-600
  // Au clic : subscription_plan='premium', subscription_status='ACTIVE', subscription_start_at=NOW(), subscription_end_at=NOW() + 365 days
  const handleActivatePopulaireAnnuel = async (p: Pharmacie) => {
    try {
      const updated = await activateSubscriptionInDB(p.id, { planType: 'premium_140k' });
      if (!updated) {
        showToast(`⚠️ Erreur Supabase lors de l'activation PLAN STAR ANNUEL pour "${p.nom}".`);
        return;
      }
      await fetchPharmacies();
      setPharmacies(loadPharmacies());
      showToast(`👑 "${p.nom}" activée en PLAN STAR ANNUEL (140.000F) pour 1 an en DB !`);
    } catch (err: any) {
      console.error('[SuperAdmin] Erreur activation PLAN STAR ANNUEL:', {
        pharmacyId: p.id,
        nom: p.nom,
        error: err,
      });
      showToast(
        `⚠️ Activation PLAN STAR ANNUEL impossible pour "${p.nom}" : ${err?.message || 'Erreur inconnue'}`
      );
    }
  };

  // 3. Action: Activer 1 an (90.000F) => subscription_plan='basic', subscription_status='ACTIVE', subscription_end_at = now + 365j
  const handleActivate1Year = async (p: Pharmacie) => {
    try {
      const updated = await activateSubscriptionInDB(p.id, { planType: 'basic_90k' });
      if (!updated) {
        showToast(`⚠️ Erreur Supabase lors de l'activation PLAN ANNUEL 90.000F pour "${p.nom}".`);
        return;
      }
      await fetchPharmacies();
      setPharmacies(loadPharmacies());
      showToast(`💼 "${p.nom}" activée pour 1 an STANDARD (90.000F) en DB !`);
    } catch (err: any) {
      console.error('[SuperAdmin] Erreur activation PLAN ANNUEL 90.000F:', {
        pharmacyId: p.id,
        nom: p.nom,
        error: err,
      });
      showToast(
        `⚠️ Activation PLAN ANNUEL 90.000F impossible pour "${p.nom}" : ${err?.message || 'Erreur inconnue'}`
      );
    }
  };

  // 4. Action: Activer enregistrement (25.000F) => GRIS AFFICHAGE_SIMPLE en bas de liste, is_registered=true, is_active=true, is_verified=true
  const handleActivateRegistration = async (p: Pharmacie) => {
    const nowIso = new Date().toISOString();
    const updates: Partial<Pharmacie> = {
      is_registered: true,
      is_active: true,
      is_verified: true,
      is_pending: false,
      is_premium: false,
      etoile_doree: false,
      position: 2,
      is_always_visible: false,
      badge: undefined,
      subscription_plan: 'basic',
      plan: 'register',
      subscription_status: 'AFFICHAGE_SIMPLE',
      subscription_end_at: undefined,
      prix: 25000,
      updated_at: nowIso,
    };

    const dbPatch = {
      ...updates,
      badge: null,
      subscription_end_at: null,
      subscription_end: null,
      subscription_end_date: null,
    };

    const apiRes = await mutatePharmacyViaAdminApiDetailed(p.id, dbPatch, 'CHANGE_PLAN');
    if (!apiRes.ok) {
      console.error('[SuperAdmin] Erreur activation enregistrement 25k:', {
        pharmacyId: p.id,
        nom: p.nom,
        apiRes,
      });
      showToast(
        `⚠️ Erreur Supabase (25.000F) pour "${p.nom}" : ${formatSupabaseErrorDetails(apiRes)}`
      );
      return;
    }

    await Promise.all([fetchPharmacies(), refreshDemandes()]);
    setPharmacies(loadPharmacies());
    showToast(`✅ Enregistrement (25.000F) validé pour "${p.nom}" en mode AFFICHAGE SIMPLE (badge gris).`);
  };

  // 5. Action: Désactiver => is_active=false
  const handleDeactivate = async (p: Pharmacie) => {
    const updates: Partial<Pharmacie> = {
      is_active: false,
      updated_at: new Date().toISOString(),
    };

    const apiRes = await mutatePharmacyViaAdminApiDetailed(p.id, updates, 'UPDATE_PHARMACY');
    if (!apiRes.ok) {
      console.error('[SuperAdmin] Erreur désactivation pharmacie:', {
        pharmacyId: p.id,
        nom: p.nom,
        apiRes,
      });
      showToast(
        `⚠️ Impossible de désactiver "${p.nom}" : ${formatSupabaseErrorDetails(apiRes)}`
      );
      return;
    }

    await fetchPharmacies();
    setPharmacies(loadPharmacies());
    showToast(`⛔ "${p.nom}" désactivée.`);
  };

  // 6. Action: Réactiver => is_active=true
  const handleReactivate = async (p: Pharmacie) => {
    const updates: Partial<Pharmacie> = {
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const apiRes = await mutatePharmacyViaAdminApiDetailed(p.id, updates, 'UPDATE_PHARMACY');
    if (!apiRes.ok) {
      console.error('[SuperAdmin] Erreur réactivation pharmacie:', {
        pharmacyId: p.id,
        nom: p.nom,
        apiRes,
      });
      showToast(
        `⚠️ Impossible de réactiver "${p.nom}" : ${formatSupabaseErrorDetails(apiRes)}`
      );
      return;
    }

    await fetchPharmacies();
    setPharmacies(loadPharmacies());
    showToast(`✅ "${p.nom}" réactivée.`);
  };

  // 7. Action: Prolonger (+30 jours)
  const handleExtend = async (p: Pharmacie) => {
    const rawEnd = p.subscription_end_at || p.subscription_end;
    const currentEnd = rawEnd ? new Date(rawEnd) : new Date();
    const baseTime = currentEnd.getTime() > Date.now() ? currentEnd.getTime() : Date.now();
    const newEnd = new Date(baseTime + 30 * 24 * 3600 * 1000);
    const daysLeft = Math.ceil((newEnd.getTime() - Date.now()) / 86400000);
    const updates: Partial<Pharmacie> = {
      is_active: true,
      subscription_status: 'ACTIVE',
      subscription_end_at: newEnd.toISOString(),
      subscription_end: newEnd.toISOString(),
      subscription_days_left: daysLeft,
      updated_at: new Date().toISOString(),
    };

    const apiRes = await mutatePharmacyViaAdminApiDetailed(p.id, updates, 'CHANGE_PLAN');
    if (!apiRes.ok) {
      console.error('[SuperAdmin] Erreur prolongation +30j:', {
        pharmacyId: p.id,
        nom: p.nom,
        apiRes,
      });
      showToast(
        `⚠️ Impossible de prolonger "${p.nom}" : ${formatSupabaseErrorDetails(apiRes)}`
      );
      return;
    }

    await fetchPharmacies();
    setPharmacies(loadPharmacies());
    showToast(`⏳ Abonnement prolongé de 30 jours pour "${p.nom}" (Fin : ${newEnd.toLocaleDateString('fr-FR')}).`);
  };

  // 8. Action Super Admin : Bascule manuelle ACTIVE <-> AFFICHAGE_SIMPLE
  const handleToggleSubscriptionStatus = async (p: Pharmacie) => {
    const currentlyActive = isPharmacyChatSubscriptionActive(p);
    const nextStatus: 'ACTIVE' | 'AFFICHAGE_SIMPLE' = currentlyActive
      ? 'AFFICHAGE_SIMPLE'
      : 'ACTIVE';
    try {
      await setPharmacySubscriptionStatusSuperAdmin(p.id, nextStatus);
      await fetchPharmacies();
      setPharmacies(loadPharmacies());
      showToast(
        nextStatus === 'ACTIVE'
          ? `✅ "${p.nom}" passée en ACTIVE (chat & photos débloqués).`
          : `🔒 "${p.nom}" repassée en AFFICHAGE SIMPLE (chat & photos verrouillés).`
      );
    } catch (err: any) {
      console.error('[SuperAdmin] Erreur bascule statut abonnement:', {
        pharmacyId: p.id,
        nextStatus,
        error: err,
      });
      showToast(
        `⚠️ Impossible de passer "${p.nom}" en ${nextStatus} : ${err?.message || 'Erreur inconnue'}`
      );
    }
  };



  // Computed Stats
  const totalCount = pharmacies.length;
  const activeCount = pharmacies.filter((p) => p.is_active !== false).length;
  const inactiveCount = pharmacies.filter((p) => p.is_active === false).length;

  // Filtered pharmacies
  const filteredPharmacies = pharmacies.filter((p) => {
    const term = searchTerm.toLowerCase().trim();
    const matchName = p.nom.toLowerCase().includes(term);
    const matchEmail = (p.email_pro || '').toLowerCase().includes(term);
    const matchQuartier = (p.quartier || p.adresse || '').toLowerCase().includes(term);
    const matchesSearch = !term || matchName || matchEmail || matchQuartier;

    if (!matchesSearch) return false;

    if (statusFilter === 'active') {
      return p.is_active !== false;
    }
    if (statusFilter === 'inactive') {
      return p.is_active === false;
    }
    return true;
  });

  // Computed Signalements stats
  const pendingSignalementsCount = signalements.filter((s) => s.status === 'pending').length;

  const filteredSignalements = signalements.filter((s) => {
    if (signalementFilter === 'all') return true;
    return s.status === signalementFilter;
  });

  // Helper formatting subscription end date
  const formatSubscriptionEnd = (p: Pharmacie) => {
    const rawEnd = p.subscription_end_at || p.subscription_end;
    if (!rawEnd) {
      return <span className="text-slate-500 italic text-xs">Non défini</span>;
    }
    const end = new Date(rawEnd);
    const isExpired = end.getTime() < Date.now();
    const daysLeft = Math.ceil((end.getTime() - Date.now()) / (24 * 3600 * 1000));

    return (
      <div className="flex flex-col">
        <span className={`font-mono text-xs font-bold ${isExpired ? 'text-red-400' : 'text-emerald-300'}`}>
          {end.toLocaleDateString('fr-FR')}
        </span>
        <span className="text-[10px] text-slate-400">
          {isExpired ? 'Expiré' : `(reste ${daysLeft}j)`}
        </span>
      </div>
    );
  };

  // If NOT authenticated, render the dedicated Super Admin Gate
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-950 py-10 px-4 sm:px-6 flex flex-col items-center justify-center font-sans antialiased text-slate-100">
        <div className="w-full max-w-md bg-slate-900 border-2 border-amber-500/40 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative overflow-hidden animate-in fade-in">
          <div className="absolute top-0 right-0 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

          {/* Header */}
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center font-bold text-2xl shadow-lg">
              {twoFactorChallengeToken ? <ShieldCheck className="w-7 h-7" /> : '👑'}
            </div>
            <h1 className="text-2xl font-black text-white tracking-tight">
              {twoFactorChallengeToken ? 'Vérification 2FA' : 'Espace Super Admin'}
            </h1>
            <p className="text-xs text-amber-200/80 font-medium">
              {twoFactorChallengeToken
                ? useBackupCodeMode
                  ? 'Entrez l’un de vos codes de secours à usage unique'
                  : 'Entrez le code à 6 chiffres de Google Authenticator'
                : "Accès ultra-sécurisé réservé à l'administration EFA GARDE Togo"}
            </p>
          </div>

          {gateError && !isGateLocked && (
            <div className="p-3.5 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{gateError}</span>
            </div>
          )}

          {!twoFactorChallengeToken ? (
            <form onSubmit={handleGateLogin} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300">
                  Email Super Admin :
                </label>
                <input
                  type="email"
                  required
                  value={gateEmail}
                  onChange={(e) => setGateEmail(e.target.value)}
                  placeholder="admin@efagarde.tg"
                  className="w-full bg-slate-800 text-white px-4 py-3 rounded-xl border border-slate-700 text-sm focus:outline-none focus:border-amber-400 shadow-inner font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300">
                  Mot de passe Super Admin :
                </label>
                <div className="relative">
                  <input
                    type={showGatePassword ? "text" : "password"}
                    required
                    value={gatePassword}
                    onChange={(e) => setGatePassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-800 text-white pl-4 pr-10 py-3 rounded-xl border border-slate-700 text-sm focus:outline-none focus:border-amber-400 shadow-inner font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGatePassword(!showGatePassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-gray-500 hover:text-gray-300 transition-colors p-1"
                    aria-label={showGatePassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  >
                    {showGatePassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isGateSubmitting}
                className="w-full min-h-[50px] py-3.5 px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 active:bg-amber-300 text-slate-950 font-black text-sm shadow-xl shadow-amber-500/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98 disabled:opacity-60"
              >
                <span>
                  {isGateSubmitting ? 'Vérification...' : 'Déverrouiller le Super Admin'}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>

              {isGateLocked && (
                <p className="text-xs text-red-400 text-center font-semibold pt-0.5">
                  Trop de tentatives, réessayez dans 5 minutes. Il reste {gateRemainingMinutes} min.
                </p>
              )}

              <p className="text-[11px] text-slate-400 text-center font-medium">
                3 tentatives max, blocage 5 min.
              </p>
            </form>
          ) : (
            <form onSubmit={handleGateTwoFactorSubmit} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300">
                  {useBackupCodeMode
                    ? 'Code de secours (8 caractères) :'
                    : 'Code Google Authenticator (6 chiffres) :'}
                </label>
                <input
                  type="text"
                  inputMode={useBackupCodeMode ? 'text' : 'numeric'}
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  maxLength={useBackupCodeMode ? 12 : 6}
                  value={twoFactorInputCode}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTwoFactorInputCode(
                      useBackupCodeMode
                        ? val.toUpperCase()
                        : val.replace(/\D/g, '').slice(0, 6)
                    );
                  }}
                  placeholder={useBackupCodeMode ? 'XXXX-XXXX' : '000000'}
                  className="w-full bg-slate-800 text-white px-4 py-3.5 rounded-xl border border-slate-700 text-lg text-center tracking-[0.25em] focus:outline-none focus:border-amber-400 shadow-inner font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={isGateSubmitting}
                className="w-full min-h-[50px] py-3.5 px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 active:bg-amber-300 text-slate-950 font-black text-sm shadow-xl shadow-amber-500/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98 disabled:opacity-60"
              >
                <span>
                  {isGateSubmitting ? 'Vérification...' : 'Vérifier et entrer'}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>

              {isGateLocked && (
                <p className="text-xs text-red-400 text-center font-semibold pt-0.5">
                  Trop de tentatives, réessayez dans 5 minutes. Il reste {gateRemainingMinutes} min.
                </p>
              )}

              <div className="text-center space-y-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setUseBackupCodeMode(!useBackupCodeMode);
                    setTwoFactorInputCode('');
                    setGateError(null);
                  }}
                  className="text-xs font-bold text-amber-400 hover:text-amber-300 underline cursor-pointer"
                >
                  {useBackupCodeMode
                    ? 'Utiliser le code à 6 chiffres Google Authenticator'
                    : 'Utiliser un code de secours'}
                </button>
                <p className="text-[11px] text-slate-400 font-medium">
                  3 tentatives max, blocage 5 min.
                </p>
              </div>
            </form>
          )}

          <div className="pt-2 border-t border-slate-800 text-center">
            {twoFactorChallengeToken ? (
              <button
                type="button"
                onClick={() => {
                  setTwoFactorChallengeToken(null);
                  setTwoFactorInputCode('');
                  setUseBackupCodeMode(false);
                  setGateError(null);
                }}
                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                ← Retour à l'étape précédente
              </button>
            ) : (
              <button
                type="button"
                onClick={onNavigateToLogin}
                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                ← Retour à la connexion pharmacien
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Super Admin Authenticated View
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased pb-20">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-emerald-500 text-slate-950 font-black px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-2 text-xs sm:text-sm animate-in fade-in slide-in-from-top-4">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 sm:px-6 py-3.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white p-1.5 flex items-center justify-center shadow-md">
              <Logo className="w-full h-full" variant="blue" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black uppercase text-amber-400 tracking-wider">
                  SUPER ADMIN DASHBOARD
                </span>
                <span className="text-[10px] bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full border border-amber-500/30 font-mono">
                  PROD / TOGO
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Gestion officielle des officines de garde de Lomé
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToMap}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Carte publique</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-2 rounded-xl bg-red-950/50 hover:bg-red-900/60 border border-red-500/30 text-red-200 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
              title="Déconnexion"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Quitter</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Bannières d'alerte instantanée */}
        {pendingPharmacies.length > 0 && (
          <div className="p-4 rounded-3xl bg-amber-500/15 border-2 border-amber-500/60 text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xl animate-in fade-in">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center font-black text-xl shrink-0">
                🔔
              </div>
              <div>
                <h4 className="font-black text-white text-sm">
                  Quelqu'un a souscrit ! ({pendingPharmacies.length} en attente)
                </h4>
                <p className="text-xs text-amber-200/80">
                  Une ou plusieurs pharmacies ont rempli le formulaire et attendent votre validation avant d'être visibles sur l'application.
                </p>
              </div>
            </div>
            <button
              onClick={() => setActiveTab('souscriptions')}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-all shadow-md cursor-pointer shrink-0"
            >
              Voir les souscriptions ({pendingPharmacies.length}) →
            </button>
          </div>
        )}

        {demandesAbonnement.filter((d) => d.statut === 'en_attente').length > 0 && (
          <div className="p-4 rounded-3xl bg-emerald-500/15 border-2 border-emerald-500/50 text-emerald-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xl animate-in fade-in">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500 text-slate-950 flex items-center justify-center font-black text-xl shrink-0">
                💳
              </div>
              <div>
                <h4 className="font-black text-white text-sm">
                  Nouvelle demande de paiement 25.000 FCFA reçue !
                </h4>
                <p className="text-xs text-emerald-200/80">
                  {demandesAbonnement.filter((d) => d.statut === 'en_attente').length} demande(s) en attente de validation de paiement et de génération de code 4 chiffres.
                </p>
              </div>
            </div>
            <button
              onClick={() => setActiveTab('abonnements')}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs transition-all shadow-md cursor-pointer shrink-0"
            >
              Gérer les abonnements →
            </button>
          </div>
        )}

        {/* ONGLET SELECTOR */}
        <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3 flex-wrap">
          <button
            onClick={() => setActiveTab('souscriptions')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'souscriptions'
                ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <BellRing className="w-4 h-4" />
            <span>Quelqu'un a souscrit</span>
            {pendingPharmacies.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-[11px] font-black animate-pulse shadow-sm">
                {pendingPharmacies.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('abonnements')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'abonnements'
                ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Nouveaux Abonnements</span>
            {demandesAbonnement.filter((d) => d.statut === 'en_attente').length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[11px] font-black shadow-sm">
                {demandesAbonnement.filter((d) => d.statut === 'en_attente').length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('pharmacies')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'pharmacies'
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Pharmacies Validées ({totalCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('messages')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'messages'
                ? 'bg-sky-500 text-slate-950 shadow-lg shadow-sky-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>Messages Pharmacies</span>
          </button>

          <button
            onClick={() => setActiveTab('signalements')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'signalements'
                ? 'bg-red-600 text-white shadow-lg shadow-red-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <ShieldAlert className="w-4 h-4 text-red-400" />
            <span>Signalements & Modération</span>
            {pendingSignalementsCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-[11px] font-black animate-pulse shadow-sm">
                {pendingSignalementsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('publicites')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'publicites'
                ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Megaphone className="w-4 h-4" />
            <span>Publicités ({pubs.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('parametres')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'parametres'
                ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>Paramètres & Sécurité</span>
            {twoFactorEnabled && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-black">
                2FA ON
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'audit'
                ? 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Audit Logs</span>
          </button>
        </div>

        {/* CONTENU ONGLET 1 : SOUSCRIPTIONS EN ATTENTE (Quelqu'un a souscrit) */}
        {activeTab === 'souscriptions' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <span>🔔 Souscriptions récentes ("Quelqu'un a souscrit")</span>
                  <span className="text-xs font-mono font-bold bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full border border-amber-500/30">
                    {pendingPharmacies.length} en attente
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Les pharmacies ci-dessous ont validé leur code 4 chiffres et soumis leur formulaire. Elles ne sont <strong className="text-amber-300">PAS encore visibles sur l'application</strong>. Cliquez sur <span className="text-emerald-400 font-bold">VALIDER</span> pour les publier officiellement.
                </p>
              </div>
              <button
                onClick={refreshPending}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 self-start sm:self-auto border border-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Actualiser</span>
              </button>
            </div>

            {pendingPharmacies.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center text-slate-500 space-y-2">
                <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-500/50 mb-2" />
                <h3 className="text-sm font-bold text-slate-300">Aucune souscription en attente</h3>
                <p className="text-xs text-slate-500">Toutes les officines enregistrées ont été traitées ou publiées.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pendingPharmacies.map((item) => (
                  <div
                    key={item.id}
                    className="bg-slate-900 border-2 border-amber-500/40 rounded-3xl p-5 shadow-xl space-y-4 hover:border-amber-400 transition-all relative overflow-hidden"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="text-[10px] font-mono uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30 px-2.5 py-0.5 rounded-full font-bold">
                          À VALIDER PAR LE SUPER ADMIN
                        </span>
                        <h3 className="text-base font-black text-white mt-1.5">{item.nom}</h3>
                        <p className="text-xs text-slate-400">Responsable : {item.titulaire || 'Non précisé'}</p>
                      </div>
                      <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center justify-center font-bold text-lg">
                        🏥
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs bg-slate-950 p-3.5 rounded-2xl border border-slate-800">
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-500">Email :</span>
                        <span className="font-mono text-white">{item.email_pro || 'N/A'}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-500">Téléphone :</span>
                        <span className="font-mono text-emerald-400 font-bold">{item.phone || 'N/A'}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-500">Quartier / Emplacement :</span>
                        <span className="text-white font-medium">{item.quartier || item.adresse || 'Lomé'}</span>
                      </div>
                      {item.lat && item.lng && (
                        <div className="flex items-center justify-between text-slate-300">
                          <span className="text-slate-500">GPS :</span>
                          <span className="font-mono text-[11px] text-sky-400">
                            {Number(item.lat).toFixed(5)}, {Number(item.lng).toFixed(5)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-slate-300 pt-1 border-t border-slate-800">
                        <span className="text-slate-500">Date soumission :</span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {new Date(item.created_at || Date.now()).toLocaleString('fr-FR')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={() => handleApprovePharmacy(item.id)}
                        disabled={approvingPendingId === item.id}
                        className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-black text-xs transition-all shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                      >
                        <Check className="w-4 h-4" />
                        <span>
                          {approvingPendingId === item.id
                            ? 'VALIDATION EN COURS...'
                            : "VALIDER ET PUBLIER SUR L'APPLICATION"}
                        </span>
                      </button>
                      <button
                        onClick={() => handleRejectPharmacy(item.id)}
                        disabled={approvingPendingId === item.id}
                        className="py-3 px-3.5 rounded-xl bg-red-950/60 hover:bg-red-900 disabled:opacity-60 text-red-300 border border-red-500/30 text-xs font-bold transition-all cursor-pointer"
                        title="Refuser cette souscription"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* CONTENU ONGLET 2 : NOUVEAUX ABONNEMENTS / PAIEMENTS 25.000 FCFA & CODES 4 CHIFFRES */}
        {activeTab === 'abonnements' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <span>💳 Demandes de Paiement & Codes 4 chiffres (25.000 FCFA)</span>
                  <span className="text-xs font-mono font-bold bg-emerald-500/20 text-emerald-300 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                    {demandesAbonnement.length} demande(s)
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  1. Le pharmacien clique "Payer 25.000F via WhatsApp" sur l'application.<br />
                  2. Une demande apparaît ici automatiquement. Vous vérifiez le reçu T-Money / Moov Money reçu sur WhatsApp.<br />
                  3. Cliquez sur <strong className="text-emerald-400">"Valider le paiement & Générer code 4 chiffres"</strong>.<br />
                  4. Envoyez le code généré au pharmacien par WhatsApp pour qu'il débloque son formulaire d'inscription.
                </p>
              </div>
              <button
                onClick={refreshDemandes}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 self-start sm:self-auto border border-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Actualiser</span>
              </button>
            </div>

            {demandesAbonnement.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center text-slate-500 space-y-2">
                <CreditCard className="w-12 h-12 mx-auto text-slate-600 mb-2" />
                <h3 className="text-sm font-bold text-slate-300">Aucune demande d'abonnement pour le moment</h3>
                <p className="text-xs text-slate-500">Les demandes créées lors du clic sur le bouton WhatsApp apparaîtront ici.</p>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-950 text-slate-400 text-[11px] uppercase font-mono tracking-wider border-b border-slate-800">
                      <tr>
                        <th className="py-3.5 px-4 font-bold">Date</th>
                        <th className="py-3.5 px-4 font-bold">Pharmacie</th>
                        <th className="py-3.5 px-4 font-bold">Numéro WhatsApp</th>
                        <th className="py-3.5 px-4 font-bold">Montant</th>
                        <th className="py-3.5 px-4 font-bold">Statut & Code</th>
                        <th className="py-3.5 px-4 font-bold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-sans">
                      {demandesAbonnement.map((d) => {
                        const dateFormatted = new Date(d.created_at || Date.now()).toLocaleString('fr-FR', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                        const currentCode = d.code_validation || generatedCodes[d.id];
                        const isEnAttente = d.statut === 'en_attente';

                        // Lien WhatsApp pré-rempli pour envoyer le code 4 chiffres
                        const cleanPhone = (d.telephone || '').replace(/[^0-9]/g, '');
                        const waMsg = encodeURIComponent(
                          `Bonjour ${d.nom_pharmacie},\nVotre paiement de 25 000 FCFA a été validé avec succès par EFA Garde Togo.\n\nVoici votre CODE SECRET À 4 CHIFFRES pour débloquer votre enregistrement : *${currentCode}*\n\nEntrez ce code sur la page de paiement pour accéder au formulaire officiel d'enregistrement.`
                        );
                        const waLink = `https://wa.me/${cleanPhone.startsWith('228') ? cleanPhone : '228' + cleanPhone}?text=${waMsg}`;

                        return (
                          <tr key={d.id} className="hover:bg-slate-850/50 transition-colors">
                            <td className="py-3.5 px-4 font-mono text-xs text-slate-400 whitespace-nowrap">
                              {dateFormatted}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className="font-black text-white text-sm">{d.nom_pharmacie}</span>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs text-emerald-400 font-bold">
                              {d.telephone || 'Non précisé'}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs font-bold text-amber-300">
                              {d.montant?.toLocaleString('fr-FR') || '25 000'} FCFA
                            </td>
                            <td className="py-3.5 px-4">
                              {isEnAttente ? (
                                <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse">
                                  En attente paiement
                                </span>
                              ) : d.statut === 'rejete' ? (
                                <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-500/20 text-red-300 border border-red-500/40">
                                  Refusé
                                </span>
                              ) : (
                                <div className="space-y-1">
                                  <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                    Paiement Validé
                                  </span>
                                  {currentCode && (
                                    <div className="flex items-center gap-1.5 font-mono text-xs bg-slate-950 px-2 py-1 rounded-lg border border-emerald-500/30">
                                      <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                                      <span className="text-white font-black tracking-widest text-sm">{currentCode}</span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="flex items-center justify-end gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => handleValidatePaymentAndGenerateCode(d)}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs transition-all cursor-pointer shadow-md flex items-center gap-1.5 active:scale-95"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{isEnAttente ? 'Valider' : 'Revalider'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRejectPayment(d)}
                                  className="px-3 py-2 rounded-xl bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-500/40 font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 active:scale-95"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>Refuser</span>
                                </button>
                                {!isEnAttente && currentCode && (
                                  <a
                                    href={waLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 text-xs font-bold transition-all flex items-center gap-1.5 shadow-xs"
                                  >
                                    <Send className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>WhatsApp Code</span>
                                  </a>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* CONTENU ONGLET 3 : GESTION PHARMACIES VALIDÉES */}
        {activeTab === 'pharmacies' && (
          <div className="space-y-6 animate-in fade-in">
            {/* STATS EN HAUT : Total, Actifs, Inactifs, Clients Inscrits */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Total */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-lg flex items-center justify-between">
            <div>
              <span className="text-xs uppercase font-extrabold text-slate-400 tracking-wider">
                Total Pharmacies
              </span>
              <div className="text-2xl sm:text-3xl font-black text-white mt-1">
                {totalCount}
              </div>
              <span className="text-[11px] text-slate-400">
                Officines référencées à Lomé
              </span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-blue-500/10 text-blue-400 flex items-center justify-center font-bold text-xl border border-blue-500/20">
              <Building2 className="w-6 h-6" />
            </div>
          </div>

          {/* Actifs */}
          <div className="bg-slate-900 border border-emerald-500/30 rounded-3xl p-5 shadow-lg flex items-center justify-between bg-gradient-to-br from-slate-900 to-emerald-950/20">
            <div>
              <span className="text-xs uppercase font-extrabold text-emerald-400 tracking-wider">
                Officines Actives
              </span>
              <div className="text-2xl sm:text-3xl font-black text-emerald-300 mt-1">
                {activeCount}
              </div>
              <span className="text-[11px] text-emerald-400/80">
                Visibles et vérifiées sur la carte
              </span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-xl border border-emerald-500/40">
              <CheckCircle2 className="w-6 h-6" />
            </div>
          </div>

          {/* Inactifs */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-lg flex items-center justify-between">
            <div>
              <span className="text-xs uppercase font-extrabold text-slate-400 tracking-wider">
                Officines Inactives
              </span>
              <div className="text-2xl sm:text-3xl font-black text-slate-400 mt-1">
                {inactiveCount}
              </div>
              <span className="text-[11px] text-slate-500">
                Suspendues ou non renouvelées
              </span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center font-bold text-xl border border-slate-700">
              <XCircle className="w-6 h-6" />
            </div>
          </div>

          {/* Clients Inscrits (Table clients Supabase) */}
          <button
            type="button"
            onClick={() => {
              refreshClientsCount();
              setIsClientsModalOpen(true);
            }}
            className="bg-slate-900 border border-sky-500/30 hover:border-sky-400/60 rounded-3xl p-5 shadow-lg flex items-center justify-between bg-gradient-to-br from-slate-900 to-sky-950/20 text-left cursor-pointer transition-all"
            title="Voir la liste des clients inscrits dans Supabase"
          >
            <div>
              <span className="text-xs uppercase font-extrabold text-sky-400 tracking-wider">
                Clients Inscrits
              </span>
              <div className="text-2xl sm:text-3xl font-black text-sky-300 mt-1">
                {clientsCount}
              </div>
              <span className="text-[11px] text-sky-400/80">
                Table clients Supabase (Voir liste →)
              </span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-sky-500/20 text-sky-400 flex items-center justify-center font-bold text-xl border border-sky-500/40">
              <Phone className="w-6 h-6" />
            </div>
          </button>
        </div>

        {/* SEARCH & FILTERS BAR */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-xl flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Recherche pharmacie par nom/email */}
          <div className="relative flex-1">
            <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-3.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Recherche pharmacie par nom, email, quartier..."
              className="w-full bg-slate-950 text-white pl-11 pr-4 py-3 rounded-2xl border border-slate-800 text-sm focus:outline-none focus:border-amber-400 transition-colors shadow-inner"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3.5 top-3.5 text-xs text-slate-400 hover:text-white"
              >
                ✕
              </button>
            )}
          </div>

          {/* Status Filter Tabs */}
          <div className="flex items-center gap-1.5 bg-slate-950 p-1.5 rounded-2xl border border-slate-800 shrink-0">
            <button
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-amber-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Toutes ({totalCount})
            </button>
            <button
              onClick={() => setStatusFilter('active')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                statusFilter === 'active'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Actives ({activeCount})
            </button>
            <button
              onClick={() => setStatusFilter('inactive')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                statusFilter === 'inactive'
                  ? 'bg-slate-800 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Inactives ({inactiveCount})
            </button>
          </div>
        </div>

        {/* TABLEAU : Nom | Email | Quartier | Statut (Actif/Inactif) | Fin Abonnement | Actions */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
              <span>Officines de Lomé</span>
              <span className="text-xs font-mono font-bold bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full border border-amber-500/30">
                {filteredPharmacies.length} affichée(s)
              </span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  fetchPharmacies().then(() => setPharmacies(loadPharmacies())).catch(() => {});
                  showToast('Liste rafraîchie');
                }}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                title="Rafraîchir les données"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Actualiser</span>
              </button>
            </div>
          </div>

          {filteredPharmacies.length === 0 ? (
            <div className="p-12 text-center text-slate-400 space-y-2">
              <p className="text-sm font-semibold">Aucune pharmacie ne correspond à votre recherche.</p>
              <p className="text-xs text-slate-500">Essayez avec un autre mot-clé ou réinitialisez les filtres.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-950/70 border-b border-slate-800 text-[11px] font-black uppercase text-slate-400 tracking-wider">
                    <th className="py-3.5 px-4 sm:px-6">Nom</th>
                    <th className="py-3.5 px-4">Email</th>
                    <th className="py-3.5 px-4">Quartier</th>
                    <th className="py-3.5 px-4">Statut</th>
                    <th className="py-3.5 px-4">Fin Abonnement</th>
                    <th className="py-3.5 px-4 sm:px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs text-slate-200">
                  {filteredPharmacies.map((p) => {
                    const isActive = p.is_active !== false;
                    const isRegistered = p.is_registered === true || p.is_verified === true || p.is_active === true;

                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-800/40 transition-colors"
                      >
                        {/* Nom */}
                        <td className="py-4 px-4 sm:px-6 font-bold text-white">
                          <div className="flex flex-col">
                            <span className="text-sm font-black">{p.nom}</span>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className="text-[10px] font-mono text-emerald-400 font-bold bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-500/20">
                                {p.id}
                              </span>
                              {p.plan && (
                                <span className="text-[10px] uppercase font-bold text-slate-400">
                                  Plan: {p.plan}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Email */}
                        <td className="py-4 px-4 font-mono text-slate-300">
                          {p.email_pro ? (
                            <span className="truncate max-w-[160px] block" title={p.email_pro}>
                              {p.email_pro}
                            </span>
                          ) : (
                            <span className="text-slate-500 italic">Non renseigné</span>
                          )}
                        </td>

                        {/* Quartier */}
                        <td className="py-4 px-4 text-slate-300">
                          <span className="font-medium">
                            {p.quartier || p.adresse.split(',')[0] || 'Lomé'}
                          </span>
                        </td>

                        {/* Statut (Actif/Inactif + Abonnement Chat + Plan Badge) */}
                        <td className="py-4 px-4">
                          <div className="flex flex-col gap-1.5 items-start">
                            {isActive ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                Visible
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-slate-800 text-slate-400 border border-slate-700">
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                                Inactif
                              </span>
                            )}

                            {isPharmacyChatSubscriptionActive(p) ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-600/25 text-emerald-300 border border-emerald-500/40">
                                💬 ACTIVE (Chat & Photos)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-300 border border-amber-500/40">
                                🔒 AFFICHAGE SIMPLE
                              </span>
                            )}

                            {/* Badges officiels du plan EFA GARDE */}
                            {isPharmacyChatSubscriptionActive(p) &&
                              (p.plan === 'populaire_annuel' ||
                                String(p.subscription_status || '').toUpperCase() === 'STAR_ANNUEL' ||
                                String(p.subscription_status || '').toUpperCase() === 'STAR_ANNUAL') && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-gradient-to-r from-yellow-400 to-yellow-600 text-slate-950 shadow-xs">
                                  👑 POPULAIRE ANNUEL
                                </span>
                              )}
                            {isPharmacyChatSubscriptionActive(p) &&
                              (p.plan === 'populaire_mensuel' ||
                                String(p.subscription_status || '').toUpperCase() === 'STAR_MENSUEL' ||
                                String(p.subscription_status || '').toUpperCase() === 'STAR_MONTHLY') && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-yellow-500 text-slate-950 shadow-xs">
                                  ⭐ POPULAIRE MENSUEL
                                </span>
                              )}
                            {isPharmacyChatSubscriptionActive(p) &&
                              p.plan !== 'populaire_annuel' &&
                              p.plan !== 'populaire_mensuel' &&
                              !p.etoile_doree &&
                              !p.is_premium &&
                              (p.plan === 'annual' ||
                                p.plan === '60k' ||
                                String(p.subscription_status || '').toUpperCase().startsWith('STANDARD')) && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                  💼 90K ANNUEL
                                </span>
                              )}
                            {p.is_registered && !isPharmacyChatSubscriptionActive(p) && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700/80 text-slate-300 border border-slate-600">
                                📝 ENREGISTREMENT 25K (GRIS)
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Fin Abonnement */}
                        <td className="py-4 px-4">
                          {formatSubscriptionEnd(p)}
                        </td>

                        {/* Actions */}
                        <td className="py-4 px-4 sm:px-6 text-right">
                          <div className="flex items-center justify-end flex-wrap gap-1.5">
                            {/* BOUTON MODAL CHOIX PLAN + DURÉE */}
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPharmaForModal(p);
                                setIsModalOpen(true);
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-[11px] shadow-sm transition-all cursor-pointer active:scale-95 flex items-center gap-1"
                              title="Ouvrir le modal de sélection plan + durée DB"
                            >
                              <Sparkles className="w-3.5 h-3.5 fill-slate-950" />
                              <span>⚡ Choix plan (Modal)</span>
                            </button>

                            {/* BOUTON PLAN STAR MENSUEL (15.000F) : couleur jaune bg-yellow-500 */}
                            <button
                              type="button"
                              onClick={() => handleActivatePopulaireMensuel(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-black text-[11px] shadow-sm transition-all cursor-pointer active:scale-95"
                              title="Activer PLAN STAR MENSUEL (15.000F / mois, position 0)"
                            >
                              ⭐ Plan Star Mensuel (15.000F)
                            </button>

                            {/* BOUTON PLAN STAR ANNUEL (140.000F) : couleur jaune dégradé bg-gradient-to-r from-yellow-400 to-yellow-600 */}
                            <button
                              type="button"
                              onClick={() => handleActivatePopulaireAnnuel(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-yellow-400 to-yellow-600 hover:from-yellow-300 hover:to-yellow-500 text-slate-950 font-black text-[11px] shadow-md transition-all cursor-pointer active:scale-95"
                              title="Activer PLAN STAR ANNUEL (140.000F / an, position 0)"
                            >
                              👑 Plan Star Annuel (140.000F)
                            </button>

                            {/* Activer 1 an 90k */}
                            <button
                              type="button"
                              onClick={() => handleActivate1Year(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 hover:text-white font-bold text-[11px] transition-all cursor-pointer shadow-xs active:scale-95"
                              title="Activer l'officine pour 1 an (90.000 FCFA)"
                            >
                              💼 Activer 1 an (90.000F)
                            </button>

                            {/* Activer enregistrement (25.000F) */}
                            <button
                              type="button"
                              onClick={() => handleActivateRegistration(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 hover:text-white font-bold text-[11px] transition-all cursor-pointer shadow-xs active:scale-95"
                              title="Valider l'enregistrement officiel (25.000 FCFA)"
                            >
                              📝 Activer enreg. (25.000F)
                            </button>

                            {/* Prolonger +30j */}
                            <button
                              type="button"
                              onClick={() => handleExtend(p)}
                              className="px-2.5 py-1.5 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 text-blue-300 hover:text-white font-bold text-[11px] transition-all cursor-pointer shadow-xs active:scale-95"
                              title="Prolonger l'abonnement de 30 jours"
                            >
                              ⏳ Prolonger +30j
                            </button>

                            {/* BOUTON MANUEL SUPER ADMIN : ACTIVE <-> AFFICHAGE_SIMPLE */}
                            <button
                              type="button"
                              onClick={() => handleToggleSubscriptionStatus(p)}
                              className={`px-2.5 py-1.5 rounded-xl font-black text-[11px] shadow-xs transition-all cursor-pointer active:scale-95 border ${
                                isPharmacyChatSubscriptionActive(p)
                                  ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
                                  : 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
                              }`}
                              title={
                                isPharmacyChatSubscriptionActive(p)
                                  ? 'Repasser en AFFICHAGE SIMPLE (bloquer chat & photos)'
                                  : 'Passer en ACTIVE (autoriser chat & photos)'
                              }
                            >
                              {isPharmacyChatSubscriptionActive(p)
                                ? '🔒 Passer AFFICHAGE SIMPLE'
                                : '💬 Passer ACTIVE'}
                            </button>

                            {/* Désactiver / Réactiver toggle */}
                            {isActive ? (
                              <button
                                type="button"
                                onClick={() => handleDeactivate(p)}
                                className="px-2.5 py-1.5 rounded-xl bg-red-950/60 hover:bg-red-900 border border-red-500/40 text-red-300 font-bold text-[11px] transition-all cursor-pointer shadow-xs active:scale-95"
                                title="Désactiver l'officine"
                              >
                                Désactiver
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleReactivate(p)}
                                className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition-all cursor-pointer shadow-xs active:scale-95"
                                title="Réactiver l'officine"
                              >
                                Réactiver
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    )}

    {/* CONTENU ONGLET : MESSAGERIE RECIPROQUE SUPER ADMIN <-> PHARMACIES */}
    {activeTab === 'messages' && (
      <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-xl overflow-hidden flex flex-col md:flex-row min-h-[480px] max-h-[72vh] animate-in fade-in">
        {/* Liste Pharmacies */}
        <div className="w-full md:w-72 border-b md:border-b-0 md:border-r border-slate-800 flex flex-col bg-slate-950/60 overflow-y-auto max-h-56 md:max-h-none">
          <div className="p-3.5 border-b border-slate-800 flex items-center justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-sky-400">
              Pharmacies ({pharmacies.length})
            </span>
            <button
              type="button"
              onClick={() => {
                fetchPharmacies().then(setPharmacies).catch(() => {});
                fetchConversations().catch(() => {});
              }}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              title="Actualiser"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="p-2 space-y-1.5">
            {pharmacies.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Aucune pharmacie chargée.
              </div>
            ) : (
              pharmacies.map((ph) => {
                const isSelected = selectedChatPharma?.id === ph.id;
                return (
                  <button
                    key={ph.id}
                    type="button"
                    onClick={() => setSelectedChatPharma(ph)}
                    className={`w-full text-left p-3 rounded-2xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-bold text-xs truncate">{ph.nom}</div>
                    <div className="text-[10px] text-slate-400 font-mono truncate mt-0.5">
                      {ph.phone || ph.tel || ph.quartier || 'Lomé'}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Fil de discussion bidirectionnel */}
        <div className="flex-1 flex flex-col bg-slate-950/40 min-h-[340px]">
          {selectedChatPharma ? (
            <>
              <div className="p-3.5 border-b border-slate-800 bg-slate-900/80 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-white">
                    👑 Super Admin ↔ 🏥 {selectedChatPharma.nom}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Messagerie directe réciproque • Synchronisation Supabase
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const conv = getOrCreateSuperAdminConversation(selectedChatPharma.id);
                    fetchMessages(conv.id).then(setAdminChatMessages).catch(() => {});
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Actualiser</span>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {adminChatMessages.length === 0 ? (
                  <div className="text-center py-12 text-slate-500 text-xs">
                    Aucun message échangé avec {selectedChatPharma.nom}. Écrivez ci-dessous.
                  </div>
                ) : (
                  adminChatMessages.map((m) => {
                    const isAdminSender = m.sender === 'admin' || m.sender_type === 'admin';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAdminSender ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[80%] px-3.5 py-2 rounded-2xl text-xs shadow ${
                            isAdminSender
                              ? 'bg-sky-600 text-white rounded-br-none'
                              : 'bg-slate-800 text-slate-100 border border-slate-700 rounded-bl-none'
                          }`}
                        >
                          <div className="text-[10px] font-bold opacity-75 mb-0.5">
                            {isAdminSender ? '👑 Super Admin' : `🏥 ${selectedChatPharma.nom}`}
                          </div>
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {m.texte}
                          </p>
                          <div className="text-[9px] opacity-70 mt-1 text-right">
                            {new Date(m.created_at).toLocaleTimeString('fr-FR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <form
                onSubmit={handleSendAdminMessage}
                className="p-3 border-t border-slate-800 bg-slate-900 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={adminMsgText}
                  onChange={(e) => setAdminMsgText(e.target.value)}
                  placeholder={`Message pour ${selectedChatPharma.nom}...`}
                  className="flex-1 h-11 bg-slate-950 text-white px-4 rounded-xl border border-slate-700 text-sm focus:outline-none focus:border-sky-400"
                />
                <button
                  type="submit"
                  disabled={!adminMsgText.trim()}
                  className="h-11 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-black text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>Envoyer</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-slate-500 text-xs">
              Sélectionnez une pharmacie à gauche pour démarrer la discussion.
            </div>
          )}
        </div>
      </div>
    )}

    {/* CONTENU ONGLET 4 : SIGNALEMENTS & MODÉRATION */}
    {activeTab === 'signalements' && (
      <div className="space-y-6 animate-in fade-in">
        {/* SIGNALEMENTS STATS */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-slate-900 border border-red-500/30 rounded-3xl p-5 shadow-lg flex items-center justify-between bg-gradient-to-br from-slate-900 to-red-950/20">
                <div>
                  <span className="text-xs uppercase font-extrabold text-red-400 tracking-wider">
                    En attente
                  </span>
                  <div className="text-2xl sm:text-3xl font-black text-white mt-1">
                    {pendingSignalementsCount}
                  </div>
                  <span className="text-[11px] text-red-300/80">
                    Nécessitent une modération
                  </span>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-red-500/20 text-red-400 flex items-center justify-center font-bold text-xl border border-red-500/30">
                  <AlertTriangle className="w-6 h-6" />
                </div>
              </div>

              <div className="bg-slate-900 border border-emerald-500/30 rounded-3xl p-5 shadow-lg flex items-center justify-between">
                <div>
                  <span className="text-xs uppercase font-extrabold text-emerald-400 tracking-wider">
                    Résolus / Débloqués
                  </span>
                  <div className="text-2xl sm:text-3xl font-black text-emerald-300 mt-1">
                    {signalements.filter((s) => s.status === 'resolved').length}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Conversations rétablies
                  </span>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center font-bold text-xl border border-emerald-500/20">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-lg flex items-center justify-between">
                <div>
                  <span className="text-xs uppercase font-extrabold text-slate-400 tracking-wider">
                    Bannis
                  </span>
                  <div className="text-2xl sm:text-3xl font-black text-rose-400 mt-1">
                    {signalements.filter((s) => s.status === 'banned').length}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Sanctionnés
                  </span>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-400 flex items-center justify-center font-bold text-xl border border-rose-500/20">
                  <Ban className="w-6 h-6" />
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-lg flex items-center justify-between">
                <div>
                  <span className="text-xs uppercase font-extrabold text-slate-400 tracking-wider">
                    Total Signalements
                  </span>
                  <div className="text-2xl sm:text-3xl font-black text-white mt-1">
                    {signalements.length}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Historique modération
                  </span>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center font-bold text-xl border border-slate-700">
                  <ShieldAlert className="w-6 h-6" />
                </div>
              </div>
            </div>

            {/* FILTER BAR FOR SIGNALEMENTS */}
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-xl flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider mr-2">
                  Statut :
                </span>
                {(['pending', 'all', 'resolved', 'ignored', 'banned'] as const).map((st) => {
                  const labels: Record<string, string> = {
                    pending: 'En attente',
                    all: 'Tous',
                    resolved: 'Résolus',
                    ignored: 'Ignorés',
                    banned: 'Bannis',
                  };
                  const active = signalementFilter === st;
                  return (
                    <button
                      key={st}
                      onClick={() => setSignalementFilter(st)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        active
                          ? 'bg-amber-500 text-slate-950 font-black shadow-md'
                          : 'bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-750'
                      }`}
                    >
                      {labels[st]}
                    </button>
                  );
                })}
              </div>

              <button
                onClick={refreshSignalements}
                className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer border border-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Actualiser</span>
              </button>
            </div>

            {/* TABLE / LIST OF SIGNALEMENTS */}
            <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-xl overflow-hidden">
              {filteredSignalements.length === 0 ? (
                <div className="py-16 text-center text-slate-500 space-y-2">
                  <ShieldCheck className="w-12 h-12 mx-auto text-slate-600 mb-2" />
                  <p className="text-sm font-semibold">Aucun signalement dans cette vue</p>
                  <p className="text-xs text-slate-600">Aucun litige ou harcèlement en attente de modération.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-950 text-slate-400 text-[11px] uppercase font-mono tracking-wider border-b border-slate-800">
                      <tr>
                        <th className="py-3.5 px-4 font-bold">Date</th>
                        <th className="py-3.5 px-4 font-bold">Parties</th>
                        <th className="py-3.5 px-4 font-bold">Motif & Détails</th>
                        <th className="py-3.5 px-4 font-bold">Statut</th>
                        <th className="py-3.5 px-4 font-bold text-right">Actions Modération</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-sans">
                      {filteredSignalements.map((s) => {
                        const dateFormatted = new Date(s.created_at).toLocaleString('fr-FR', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        });

                        return (
                          <tr key={s.id} className="hover:bg-slate-850/50 transition-colors">
                            <td className="py-3.5 px-4 font-mono text-xs text-slate-400 whitespace-nowrap">
                              {dateFormatted}
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="space-y-0.5">
                                <p className="font-bold text-white text-xs">
                                  Émetteur : <span className="text-amber-300">{s.reporter_id.startsWith('pharma') ? s.pharmacy_nom || 'Pharmacie' : getClientDisplayName(s.reporter_id)}</span>
                                </p>
                                <p className="text-[11px] text-slate-400">
                                  Signalé : <span className="text-slate-300">{s.reported_id.startsWith('pharma') ? s.pharmacy_nom || s.reported_id : getClientDisplayName(s.reported_id)}</span>
                                </p>
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="space-y-1">
                                <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  s.reason === 'Harcèlement'
                                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                    : s.reason === 'Injures'
                                    ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                                    : s.reason === 'Spam'
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                    : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                                }`}>
                                  {s.reason}
                                </span>
                                {s.description && (
                                  <p className="text-xs text-slate-300 italic max-w-xs break-words">
                                    "{s.description}"
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold ${
                                s.status === 'pending'
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse'
                                  : s.status === 'resolved'
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : s.status === 'banned'
                                  ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                                  : 'bg-slate-800 text-slate-400 border border-slate-700'
                              }`}>
                                {s.status === 'pending'
                                  ? 'En attente'
                                  : s.status === 'resolved'
                                  ? 'Résolu'
                                  : s.status === 'banned'
                                  ? 'Banni'
                                  : 'Ignoré'}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                <button
                                  onClick={() => handleInspectConvo(s)}
                                  className="px-2.5 py-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shadow-xs"
                                  title="Inspecter l'historique complet de la discussion"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  <span>Voir convo</span>
                                </button>

                                <button
                                  onClick={() => handleForceUnblock(s)}
                                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shadow-xs"
                                  title="Forcer le déblocage et marquer résolu"
                                >
                                  <Unlock className="w-3.5 h-3.5" />
                                  <span>Forcer Débloquer</span>
                                </button>

                                <button
                                  onClick={() => handleBan(s)}
                                  className="px-2.5 py-1.5 rounded-xl bg-red-950/60 hover:bg-red-900 text-red-300 border border-red-500/30 text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shadow-xs"
                                  title="Bannir l'auteur signalé"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>Bannir</span>
                                </button>

                                <button
                                  onClick={() => handleIgnore(s)}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-400 hover:text-white border border-slate-700 text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                                  title="Classer sans suite"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>Ignorer</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* CONTENU ONGLET 5 : GESTION PUBLICITÉS AUTOMATIQUE */}
        {activeTab === 'publicites' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Megaphone className="w-5 h-5 text-emerald-400" />
                  <span>Gestion Publicités Automatique</span>
                  <span className="text-xs font-mono font-bold bg-emerald-500/20 text-emerald-300 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                    {pubs.filter((p) => getPubStatus(p) === 'active').length} active(s)
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Les publicités s'affichent automatiquement entre leur date de début et leur date de fin, puis disparaissent sans intervention dès expiration.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={refreshPubs}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 border border-slate-700"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Actualiser</span>
                </button>
                <button
                  type="button"
                  onClick={openAddPubModal}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs transition-all shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Ajouter une pub</span>
                </button>
              </div>
            </div>

            {pubs.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center text-slate-500 space-y-3">
                <Megaphone className="w-12 h-12 mx-auto text-slate-600" />
                <h3 className="text-sm font-bold text-slate-300">Aucune publicité enregistrée</h3>
                <p className="text-xs text-slate-500">
                  Cliquez sur "Ajouter une pub" pour publier votre première annonce sponsorisée.
                </p>
                <button
                  type="button"
                  onClick={openAddPubModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Ajouter une pub</span>
                </button>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-950 text-slate-400 text-[11px] uppercase font-mono tracking-wider border-b border-slate-800">
                      <tr>
                        <th className="py-3.5 px-4 font-bold">Publicité</th>
                        <th className="py-3.5 px-4 font-bold">Période</th>
                        <th className="py-3.5 px-4 font-bold">Position & Tarif</th>
                        <th className="py-3.5 px-4 font-bold">Statut</th>
                        <th className="py-3.5 px-4 font-bold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-sans">
                      {pubs.map((pub) => {
                        const status = getPubStatus(pub);
                        const thumbUrl = pub.image_url || pub.image;
                        const positionLabel =
                          pub.position === 'accueil'
                            ? 'Accueil'
                            : pub.position === 'pharmacie'
                            ? 'Pharmacie'
                            : 'Espace Pub';

                        return (
                          <tr key={pub.id} className="hover:bg-slate-850/50 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-3 min-w-[200px]">
                                <div className="w-16 h-12 rounded-xl bg-slate-950 border border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                                  {thumbUrl ? (
                                    <img
                                      src={thumbUrl}
                                      alt={pub.titre}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <ImageIcon className="w-5 h-5 text-slate-600" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-black text-white text-xs sm:text-sm truncate max-w-[220px]">
                                    {pub.titre}
                                  </p>
                                  <p className="text-[11px] text-emerald-400 font-bold truncate max-w-[220px]">
                                    {pub.entreprise || 'Partenaire'}
                                  </p>
                                  {pub.lien && (
                                    <a
                                      href={pub.lien}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[10px] text-sky-400 hover:underline mt-0.5"
                                    >
                                      <span>Voir lien</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                                <span>
                                  {pub.date_debut} → {pub.date_fin}
                                </span>
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="space-y-1">
                                <span className="inline-flex px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-bold uppercase">
                                  {positionLabel}
                                </span>
                                {pub.note_tarif && (
                                  <p className="text-[11px] text-amber-300 font-medium">
                                    {pub.note_tarif}
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <span
                                className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                                  status === 'active'
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : status === 'expired'
                                    ? 'bg-red-500/20 text-red-300 border-red-500/40'
                                    : 'bg-slate-800 text-slate-400 border-slate-700'
                                }`}
                              >
                                {status === 'active'
                                  ? 'Active'
                                  : status === 'expired'
                                  ? 'Expirée'
                                  : status === 'scheduled'
                                  ? 'Programmée'
                                  : 'Désactivée'}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => openEditPubModal(pub)}
                                  className="px-2.5 py-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                                  title="Modifier ou prolonger la date de fin"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Modifier</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePubActif(pub)}
                                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                                    pub.actif
                                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/30'
                                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                                  }`}
                                >
                                  <Power className="w-3.5 h-3.5" />
                                  <span>{pub.actif ? 'Désactiver' : 'Activer'}</span>
                                </button>
                                {confirmDeletePubId === pub.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleDeletePub(pub)}
                                      className="px-2.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black cursor-pointer"
                                    >
                                      Confirmer
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeletePubId(null)}
                                      className="px-2 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold cursor-pointer"
                                    >
                                      Annuler
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePubId(pub.id)}
                                    className="px-2.5 py-1.5 rounded-xl bg-red-950/60 hover:bg-red-900 text-red-300 border border-red-500/30 text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                                    title="Supprimer cette publicité"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Supprimer</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* CONTENU ONGLET 6 : PARAMÈTRES SUPER ADMIN > SÉCURITÉ (2FA GOOGLE AUTHENTICATOR) */}
        {activeTab === 'parametres' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white">
                      Sécurité — Double Authentification (2FA)
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Protection TOTP Google Authenticator / Microsoft Authenticator réservée exclusivement au Super Admin.
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black border self-start sm:self-auto ${
                    twoFactorEnabled
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-800 text-slate-300 border-slate-700'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {twoFactorStatusLoading
                      ? 'Chargement...'
                      : twoFactorEnabled
                      ? '2FA Activée'
                      : '2FA Désactivée'}
                  </span>
                </span>
              </div>

              {twoFactorActionError && (
                <div className="p-3.5 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{twoFactorActionError}</span>
                </div>
              )}

              {/* État 1 : 2FA non activée -> Bouton Activer + Écran de configuration QR */}
              {!twoFactorEnabled && !twoFactorSetupData && (
                <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-white">
                      Protéger le compte Super Admin par Google Authenticator
                    </h3>
                    <p className="text-xs text-slate-400">
                      Un code à 6 chiffres renouvelé toutes les 30 secondes sera demandé après votre email et mot de passe.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleStartTwoFactorSetup}
                    disabled={twoFactorSetupLoading}
                    className="px-5 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs sm:text-sm shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center gap-2 cursor-pointer shrink-0 disabled:opacity-60"
                  >
                    <QrCode className="w-4 h-4" />
                    <span>
                      {twoFactorSetupLoading
                        ? 'Génération...'
                        : 'Activer la double authentification'}
                    </span>
                  </button>
                </div>
              )}

              {/* État 2 : Setup en cours (QR Code + Secret manuel uniquement pendant ce setup) */}
              {!twoFactorEnabled && twoFactorSetupData && (
                <div className="bg-slate-950/80 border border-amber-500/40 rounded-2xl p-5 sm:p-6 space-y-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-black text-amber-300">
                      Configurer Google Authenticator / Microsoft Authenticator
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setTwoFactorSetupData(null);
                        setTwoFactorConfirmCode('');
                        setTwoFactorActionError(null);
                      }}
                      className="text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                    <div className="flex flex-col items-center justify-center bg-white rounded-2xl p-4 w-fit mx-auto shadow-lg">
                      {twoFactorSetupData.qrCodeDataUrl.startsWith('data:image/png;base64,') && (
                        <img
                          src={twoFactorSetupData.qrCodeDataUrl}
                          alt="QR Code Google Authenticator Super Admin"
                          className="w-48 h-48 object-contain"
                        />
                      )}
                      <span className="text-[11px] font-bold text-slate-700 mt-2">
                        Scannez ce QR Code avec votre app
                      </span>
                    </div>

                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <p className="text-xs font-bold text-slate-300">
                          Ou saisissez la clé manuelle dans votre application :
                        </p>
                        <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5">
                          <code className="text-xs font-mono text-amber-300 break-all flex-1 select-all">
                            {twoFactorSetupData.manualSecret}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyText(twoFactorSetupData.manualSecret, 'secret')
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>{copiedManualSecret ? 'Copié' : 'Copier'}</span>
                          </button>
                        </div>
                      </div>

                      <form onSubmit={handleConfirmTwoFactorSetup} className="space-y-3">
                        <div className="space-y-1">
                          <label className="text-xs font-bold text-slate-300">
                            Entrez le code à 6 chiffres affiché dans l’app pour confirmer :
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            required
                            maxLength={6}
                            value={twoFactorConfirmCode}
                            onChange={(e) =>
                              setTwoFactorConfirmCode(
                                e.target.value.replace(/\D/g, '').slice(0, 6)
                              )
                            }
                            placeholder="000000"
                            className="w-full bg-slate-900 text-white px-4 py-3 rounded-xl border border-slate-700 text-base text-center tracking-[0.25em] font-mono focus:outline-none focus:border-amber-400"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={twoFactorConfirmLoading}
                          className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm cursor-pointer disabled:opacity-60"
                        >
                          {twoFactorConfirmLoading
                            ? 'Vérification...'
                            : 'Confirmer et activer la 2FA'}
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              )}

              {/* Affichage unique des 8 codes de secours juste après activation */}
              {newlyGeneratedBackupCodes && newlyGeneratedBackupCodes.length > 0 && (
                <div className="bg-amber-500/10 border-2 border-amber-500/60 rounded-2xl p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <KeyRound className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-black text-white">
                        Vos 8 codes de secours à usage unique
                      </h3>
                      <p className="text-xs text-amber-200 font-semibold mt-0.5">
                        Gardez ces codes, si vous perdez votre téléphone, vous en aurez besoin.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {newlyGeneratedBackupCodes.map((code) => (
                      <div
                        key={code}
                        className="bg-slate-950 border border-slate-700 rounded-xl py-2.5 px-3 text-center font-mono font-bold text-xs sm:text-sm text-emerald-300 select-all"
                      >
                        {code}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1 print:hidden">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(newlyGeneratedBackupCodes.join('\n'), 'codes')
                      }
                      className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>
                        {copiedBackupCodes ? 'Codes copiés !' : 'Copier les 8 codes'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 border border-slate-700 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Imprimer</span>
                    </button>
                  </div>
                </div>
              )}

              {/* État 3 : 2FA déjà activée (jamais de secret affiché ici) -> Bouton Désactiver */}
              {twoFactorEnabled && (
                <div className="bg-slate-950/70 border border-emerald-500/30 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Double authentification active via Google Authenticator</span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      Codes de secours restants disponibles :{' '}
                      <strong className="text-white font-mono">
                        {remainingBackupCodesCount}
                      </strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setDisableError(null);
                      setDisablePassword('');
                      setDisableCode('');
                      setIsDisableModalOpen(true);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-red-950/70 hover:bg-red-900 border border-red-500/40 text-red-200 font-bold text-xs cursor-pointer shrink-0"
                  >
                    Désactiver 2FA
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* CONTENU ONGLET 7 : AUDIT LOGS IMMUABLES (LECTURE SEULE) */}
        {activeTab === 'audit' && (
          <div className="space-y-5 animate-in fade-in">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center shrink-0">
                    <History className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-black text-white">
                        Journal d'audit immuable (Lecture seule)
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[10px] font-mono font-bold uppercase">
                        Append-Only
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Traçabilité complète des connexions, validations, changements de plan, 2FA et tentatives de Mass Assignment. Aucune suppression ni modification possible.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => refreshAuditLogs()}
                  disabled={auditLoading}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-2 border border-slate-700 cursor-pointer disabled:opacity-60 self-start sm:self-auto shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                  <span>{auditLoading ? 'Chargement...' : 'Actualiser'}</span>
                </button>
              </div>

              {/* Filtres */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  refreshAuditLogs();
                }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
              >
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Type d'action
                  </label>
                  <select
                    value={auditActionFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setAuditActionFilter(next);
                      refreshAuditLogs({ action: next });
                    }}
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
                  >
                    <option value="ALL">Toutes les actions</option>
                    <option value="LOGIN">LOGIN</option>
                    <option value="LOGIN_FAILED">LOGIN_FAILED</option>
                    <option value="CLIENT_REGISTER">CLIENT_REGISTER</option>
                    <option value="CLIENT_LOGIN">CLIENT_LOGIN</option>
                    <option value="VALIDATE_PHARMACY">VALIDATE_PHARMACY</option>
                    <option value="REJECT_PHARMACY">REJECT_PHARMACY</option>
                    <option value="CHANGE_PLAN">CHANGE_PLAN</option>
                    <option value="UPDATE_PHARMACY">UPDATE_PHARMACY</option>
                    <option value="DELETE_PHARMACY">DELETE_PHARMACY</option>
                    <option value="MASS_ASSIGNMENT_ATTEMPT">MASS_ASSIGNMENT_ATTEMPT</option>
                    <option value="TOGGLE_2FA">TOGGLE_2FA</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Email acteur
                  </label>
                  <input
                    type="text"
                    value={auditEmailFilter}
                    onChange={(e) => setAuditEmailFilter(e.target.value)}
                    placeholder="admin@..."
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Date début
                  </label>
                  <input
                    type="date"
                    value={auditFromDate}
                    onChange={(e) => setAuditFromDate(e.target.value)}
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Date fin
                  </label>
                  <input
                    type="date"
                    value={auditToDate}
                    onChange={(e) => setAuditToDate(e.target.value)}
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Recherche
                  </label>
                  <input
                    type="text"
                    value={auditSearchFilter}
                    onChange={(e) => setAuditSearchFilter(e.target.value)}
                    placeholder="ID cible, IP, champ..."
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
                  />
                </div>

                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    className="flex-1 h-10 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span>Filtrer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuditActionFilter('ALL');
                      setAuditEmailFilter('');
                      setAuditSearchFilter('');
                      setAuditFromDate('');
                      setAuditToDate('');
                      refreshAuditLogs({
                        action: 'ALL',
                        actorEmail: '',
                        search: '',
                        from: '',
                        to: '',
                      });
                    }}
                    className="h-10 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              </form>

              {auditError && (
                <div className="p-3.5 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{auditError}</span>
                </div>
              )}

              {/* Table Lecture Seule */}
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/60">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900/90 border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-3 px-4 font-bold">Date / Heure</th>
                      <th className="py-3 px-4 font-bold">Acteur</th>
                      <th className="py-3 px-4 font-bold">Action</th>
                      <th className="py-3 px-4 font-bold">Cible</th>
                      <th className="py-3 px-4 font-bold">Adresse IP</th>
                      <th className="py-3 px-4 font-bold">Détails (Avant → Après)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500 text-xs">
                          {auditLoading
                            ? "Chargement des événements d'audit..."
                            : "Aucun événement d'audit correspondant aux filtres."}
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => {
                        const badgeClass =
                          log.action === 'MASS_ASSIGNMENT_ATTEMPT' ||
                          log.action === 'LOGIN_FAILED' ||
                          log.action === 'DELETE_PHARMACY'
                            ? 'bg-red-500/20 text-red-300 border-red-500/40'
                            : log.action === 'VALIDATE_PHARMACY' ||
                              log.action === 'LOGIN' ||
                              log.action === 'CLIENT_REGISTER' ||
                              log.action === 'CLIENT_LOGIN'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : log.action === 'CHANGE_PLAN'
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : log.action === 'TOGGLE_2FA'
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                            : 'bg-sky-500/20 text-sky-300 border-sky-500/40';

                        return (
                          <tr key={log.id} className="hover:bg-slate-900/50 transition-colors align-top">
                            <td className="py-3 px-4 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                              {new Date(log.created_at).toLocaleString('fr-FR')}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex flex-col gap-0.5">
                                <span className="inline-flex w-fit px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-[10px] font-mono font-bold">
                                  {log.actor_role || 'USER'}
                                </span>
                                <span className="font-mono text-[11px] text-slate-300 break-all">
                                  {log.actor_email || log.actor_id || 'anonyme'}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-mono font-bold border ${badgeClass}`}>
                                {log.action}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[11px] font-semibold text-slate-300">
                                  {log.target_type || '—'}
                                </span>
                                {log.target_id && (
                                  <span className="font-mono text-[10px] text-slate-500 break-all">
                                    {log.target_id}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                              {log.ip_address || '—'}
                            </td>
                            <td className="py-3 px-4 max-w-sm">
                              {!log.old_value && !log.new_value ? (
                                <span className="text-slate-500">—</span>
                              ) : (
                                <details className="text-[11px] font-mono">
                                  <summary className="cursor-pointer text-indigo-300 hover:text-indigo-200 select-none font-bold">
                                    Voir JSON
                                  </summary>
                                  <div className="mt-1.5 space-y-1.5 bg-slate-900 border border-slate-800 rounded-xl p-2 overflow-x-auto">
                                    {log.old_value && (
                                      <div>
                                        <span className="text-rose-400 font-bold block">Avant :</span>
                                        <pre className="text-[10px] text-slate-300 whitespace-pre-wrap break-all">
                                          {JSON.stringify(log.old_value, null, 2)}
                                        </pre>
                                      </div>
                                    )}
                                    {log.new_value && (
                                      <div>
                                        <span className="text-emerald-400 font-bold block">Après :</span>
                                        <pre className="text-[10px] text-slate-300 whitespace-pre-wrap break-all">
                                          {JSON.stringify(log.new_value, null, 2)}
                                        </pre>
                                      </div>
                                    )}
                                  </div>
                                </details>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* MODAL DÉSACTIVATION 2FA (Mot de passe + Code 2FA actuel requis) */}
      {isDisableModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-white">
                Désactiver la double authentification (2FA)
              </h3>
              <button
                type="button"
                onClick={() => setIsDisableModalOpen(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {disableError && (
              <div className="p-3 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{disableError}</span>
              </div>
            )}

            <form onSubmit={handleDisableTwoFactor} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300">
                  Mot de passe Super Admin actuel :
                </label>
                <input
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-slate-800 text-white px-4 py-3 rounded-xl border border-slate-700 text-sm font-mono focus:outline-none focus:border-red-400"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300">
                  Code 2FA actuel (6 chiffres Google Authenticator) :
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={disableCode}
                  onChange={(e) =>
                    setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="000000"
                  className="w-full bg-slate-800 text-white px-4 py-3 rounded-xl border border-slate-700 text-base text-center tracking-[0.25em] font-mono focus:outline-none focus:border-red-400"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsDisableModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={disableLoading}
                  className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                >
                  {disableLoading ? 'Désactivation...' : 'Confirmer la désactivation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal d'inspection de la conversation pour modération Super Admin */}
      {inspectConvoModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl flex flex-col max-h-[85vh] text-slate-100 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-white text-base">
                    Inspection de la conversation
                  </h3>
                  <p className="text-xs text-slate-400">
                    Signalement : <span className="text-amber-300 font-bold">{inspectConvoModal.signalement.reason}</span> • ID {inspectConvoModal.conversationId}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setInspectConvoModal(null)}
                className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-950/70 rounded-2xl my-3 border border-slate-800/80">
              {inspectConvoModal.messages.length === 0 ? (
                <p className="text-center text-slate-500 text-xs py-10">
                  Aucun message enregistré dans cette conversation.
                </p>
              ) : (
                inspectConvoModal.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      m.sender === 'pharma' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl p-3 text-xs ${
                        m.sender === 'pharma'
                          ? 'bg-[#0A3D8F] text-white'
                          : 'bg-slate-800 text-slate-100 border border-slate-700'
                      }`}
                    >
                      <div className="text-[10px] font-bold opacity-75 mb-1 flex items-center gap-1.5">
                        <span>{m.sender === 'pharma' ? '🏥 Officine' : `👤 ${getClientDisplayName(m.sender_id || inspectConvoModal.signalement.reporter_id)}`}</span>
                        <span>•</span>
                        <span>{new Date(m.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      {m.type === 'image' && m.media_url && (
                        <img
                          src={m.media_url}
                          alt="Photo jointe"
                          className="max-h-48 rounded-lg mb-1 object-cover"
                        />
                      )}
                      {m.type === 'audio' && m.media_url && (
                        <div className="p-2 rounded bg-black/20 text-[11px] font-mono">
                          🎤 Message vocal ({m.audio_duration || 0}s)
                        </div>
                      )}
                      <p className="whitespace-pre-wrap leading-relaxed">{m.texte}</p>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-800 pt-3 flex-wrap gap-2">
              <span className="text-xs text-slate-400">
                {inspectConvoModal.messages.length} message(s) inspecté(s)
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    handleForceUnblock(inspectConvoModal.signalement);
                    setInspectConvoModal(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all cursor-pointer shadow-md"
                >
                  Débloquer la conversation
                </button>
                <button
                  onClick={() => setInspectConvoModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-white text-xs font-bold cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal d'activation abonnement direct en DB */}
      <ActivateSubscriptionModal
        isOpen={isModalOpen}
        pharmacie={selectedPharmaForModal}
        onClose={() => {
          setIsModalOpen(false);
          setSelectedPharmaForModal(null);
        }}
        onSuccess={async (updated) => {
          await fetchPharmacies();
          setPharmacies(loadPharmacies());
          showToast(`⚡ Abonnement de "${updated.nom}" activé avec succès en DB ! Compte à rebours synchronisé.`);
        }}
      />

      {/* Modal Ajouter / Modifier (Prolonger) Publicité */}
      {isPubModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl text-slate-100 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                  <Megaphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-white text-base">
                    {editingPub ? 'Modifier / Prolonger la pub' : 'Ajouter une publicité'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Affichage automatique entre la date de début et la date de fin.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsPubModalOpen(false);
                  setEditingPub(null);
                }}
                className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pubFormError && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs font-semibold">
                {pubFormError}
              </div>
            )}

            <form onSubmit={handleSavePub} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                    Titre de la pub *
                  </label>
                  <input
                    type="text"
                    required
                    value={pubTitre}
                    onChange={(e) => setPubTitre(e.target.value)}
                    placeholder="Ex : Promo Bilan Santé -20%"
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                    Entreprise / Annonceur
                  </label>
                  <input
                    type="text"
                    value={pubEntreprise}
                    onChange={(e) => setPubEntreprise(e.target.value)}
                    placeholder="Ex : Clinique Espoir Lomé"
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                  Image (lien URL ou upload fichier)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={pubImageUrl}
                    onChange={(e) => setPubImageUrl(e.target.value)}
                    placeholder="https://... (ou uploader ci-contre)"
                    className="flex-1 h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  />
                  <label className="h-10 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{pubUploadingImage ? 'Envoi...' : 'Uploader'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePubImageFileChange}
                      disabled={pubUploadingImage}
                      className="hidden"
                    />
                  </label>
                </div>
                {pubImageUrl && (
                  <div className="mt-2 h-24 rounded-xl overflow-hidden border border-slate-800 bg-slate-950">
                    <img
                      src={pubImageUrl}
                      alt="Aperçu"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                  Lien de redirection (WhatsApp ou Site Web)
                </label>
                <input
                  type="text"
                  value={pubLien}
                  onChange={(e) => setPubLien(e.target.value)}
                  placeholder="https://wa.me/228... ou https://siteweb.com"
                  className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                    Date de début *
                  </label>
                  <input
                    type="date"
                    required
                    value={pubDateDebut}
                    onChange={(e) => setPubDateDebut(e.target.value)}
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold uppercase text-slate-400">
                      Date de fin *
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleExtendPubDays(30)}
                        className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-bold cursor-pointer"
                      >
                        +1 mois
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExtendPubDays(90)}
                        className="px-1.5 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-[10px] font-bold cursor-pointer"
                      >
                        +3 mois
                      </button>
                    </div>
                  </div>
                  <input
                    type="date"
                    required
                    value={pubDateFin}
                    onChange={(e) => setPubDateFin(e.target.value)}
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                    Position d'affichage
                  </label>
                  <select
                    value={pubPosition}
                    onChange={(e) => setPubPosition(e.target.value as PubPosition)}
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  >
                    <option value="espace_pub">Espace Pub</option>
                    <option value="accueil">Accueil</option>
                    <option value="pharmacie">Pharmacie</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                    Note tarif interne (aide-mémoire)
                  </label>
                  <input
                    type="text"
                    value={pubNoteTarif}
                    onChange={(e) => setPubNoteTarif(e.target.value)}
                    placeholder="Ex : 1 mois = 25.000 FCFA"
                    className="w-full h-10 bg-slate-950 text-white px-3 rounded-xl border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between p-3 rounded-2xl bg-slate-950 border border-slate-800 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-white block">
                    Publicité activée (ON / OFF)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Si désactivée, la pub reste enregistrée mais n'apparaît pas aux utilisateurs.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={pubActif}
                  onChange={(e) => setPubActif(e.target.checked)}
                  className="w-5 h-5 accent-emerald-500 cursor-pointer"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsPubModalOpen(false);
                    setEditingPub(null);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={pubSaving || pubUploadingImage}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-black text-xs cursor-pointer shadow-lg shadow-emerald-500/20"
                >
                  {pubSaving ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL LISTE DES CLIENTS INSCRITS (LECTURE LIVE SUPABASE public.clients) */}
      {isClientsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-sky-500/20 text-sky-400 flex items-center justify-center border border-sky-500/30">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">
                    Clients Inscrits ({clientsList.length})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Données persistées en direct dans Supabase (table public.clients)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={refreshClientsCount}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Actualiser</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsClientsModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80 bg-slate-950/60 rounded-2xl border border-slate-800">
              {clientsList.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Aucun client inscrit trouvé dans Supabase pour le moment.
                </div>
              ) : (
                clientsList.map((c) => (
                  <div
                    key={c.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">
                        {c.nom || 'Client sans nom'}
                      </p>
                      <p className="font-mono text-sky-300">
                        {c.telephone || c.numero_whatsapp || c.numero || '—'}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {c.date_inscription
                        ? new Date(c.date_inscription).toLocaleDateString('fr-FR')
                        : '—'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SuperAdminPage;
