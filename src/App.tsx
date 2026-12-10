/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { Pharmacie } from './types';
import {
  loadAllPharmaciesWithPending,
  subscribeToStore,
  cleanExpiredMessages,
  bootstrapStoreFromSupabase,
  getBootstrapStatus,
  retryBootstrapStoreFromSupabase,
  BootstrapStatus,
} from './services/store';
import { getSession, clearSession, setSession } from './lib/auth';
import { Map } from './pages/Map';
import { DashboardPharma } from './pages/DashboardPharma';
import { PharmacienLoginPage } from './pages/PharmacienLoginPage';
import { AuthClient } from './pages/AuthClient';
import { ClientChatPage } from './pages/ClientChatPage';
import { PharmaInboxPage } from './pages/PharmaInboxPage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { QrPage } from './pages/QrPage';
import { AppMobile } from './pages/AppMobile';
import { EspacePubPage } from './pages/EspacePubPage';
import { ProfilePage } from './pages/ProfilePage';
import { PharmacienRegisterPage } from './pages/PharmacienRegisterPage';
import { PaiementInscriptionPage } from './pages/PaiementInscriptionPage';
import { AdminPharmaciesPage } from './pages/AdminPharmaciesPage';
import { SuperAdminPage } from './pages/SuperAdminPage';
import { hasValidRegistrationPaymentToken } from './lib/paymentTokens';
import { Splash } from './pages/Splash';
import { PharmaStatsPage } from './pages/PharmaStatsPage';
import { Logo } from './components/Logo';
import { BottomNav } from './components/BottomNav';
import { Sidebar } from './components/Sidebar';
import { WelcomeModal } from './components/WelcomeModal';
import { LegalOnboardingModal } from './components/LegalOnboardingModal';
import { hasUserConsentSync, checkUserConsent } from './services/consentService';
import { useUnreadConversations } from './hooks/useUnreadConversations';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { supabase } from './lib/supabase';
import {
  LogOut,
  Shield,
  User,
  MapPin,
  Megaphone,
  Phone,
  MessageCircle,
  X,
  ChevronRight,
  BarChart3,
} from 'lucide-react';

// Helpers de routage HashRouter & Normalisation stricte de path (anti-slash superflu)
export function normalizePath(rawPath: string): string {
  if (!rawPath) return '/';
  let p = rawPath.trim();
  if (p.startsWith('#')) {
    p = p.substring(1);
  }
  if (!p.startsWith('/')) {
    p = `/${p}`;
  }
  // Remplace les doubles slashes /+ par /
  p = p.replace(/\/+/g, '/');
  // Supprime le slash final superflu si longueur > 1 (ex: /super/admin/ -> /super/admin)
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p;
}

export function getRouteFromLocation(): string {
  if (typeof window === 'undefined') return '/';
  const rawHash = window.location.hash;
  if (rawHash && rawHash !== '#' && rawHash !== '#/') {
    return normalizePath(rawHash);
  }
  const pathname = window.location.pathname || '/';
  return normalizePath(pathname);
}

// Vérifie si la route est une route publique d'administration EFA (/super/admin ou /efa-admin)
export function isSuperAdminRoute(path: string): boolean {
  const p = normalizePath(path).toLowerCase();
  return (
    p === '/super/admin' ||
    p === '/efa-admin' ||
    p === '/super-admin' ||
    p === '/superadmin' ||
    p === '/super'
  );
}

export default function App() {
  const [pharmacies, setPharmacies] = useState<Pharmacie[]>(() =>
    loadAllPharmaciesWithPending()
  );
  const [activePharmaId, setActivePharmaId] = useState<string>(() => {
    return (
      localStorage.getItem('pharma_id') ||
      localStorage.getItem('efa_active_pharma_id') ||
      'pharma-1'
    );
  });

  // Splash Screen & Auth Lifecycle
  const [showSplash, setShowSplash] = useState(true);
  const [session, setLocalSession] = useState(() => getSession());
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>(() =>
    getBootstrapStatus()
  );
  const [isRetryingBootstrap, setIsRetryingBootstrap] = useState(false);

  // Welcome modal trigger : si aucun rôle n'a encore été choisi
  const [showWelcomeModal, setShowWelcomeModal] = useState<boolean>(() => {
    return (
      localStorage.getItem('efa_garde_role') == null &&
      localStorage.getItem('role') == null
    );
  });

  // Legal Onboarding Modal (Premier Lancement bloquant avant d'accéder à la carte)
  const [showLegalConsent, setShowLegalConsent] = useState<boolean>(
    () => !hasUserConsentSync()
  );

  // Vérification de secours asynchrone (check localStorage + Supabase user_consents)
  useEffect(() => {
    if (!hasUserConsentSync()) {
      checkUserConsent().then((consented) => {
        if (consented) {
          setShowLegalConsent(false);
        }
      });
    }
  }, []);

  // Current Route State - Lit immédiatement le hash (#/super/admin) pour éviter toute redirection indésirable
  const [currentPath, setCurrentPath] = useState<string>(() => {
    return getRouteFromLocation();
  });

  const [chatPharmaId, setChatPharmaId] = useState<string>(() => {
    const initial = getRouteFromLocation();
    return initial.startsWith('/chat/') ? initial.replace('/chat/', '') : '';
  });

  const navigateTo = (path: string) => {
    const cleanPath = normalizePath(path);
    if (cleanPath.startsWith('/chat/')) {
      const id = cleanPath.replace('/chat/', '');
      setChatPharmaId(id);
    }
    setCurrentPath(cleanPath);
    // Met à jour window.location.hash pour HashRouter
    window.location.hash = cleanPath;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const storedRole = (
    localStorage.getItem('efa_garde_role') ||
    localStorage.getItem('role') ||
    session?.role ||
    ''
  ).toLowerCase();

  const isClientUser = storedRole === 'client';

  const isPharmaUser =
    !isClientUser &&
    (storedRole === 'pharma' ||
      storedRole === 'pharmacien' ||
      storedRole === 'pharmacy' ||
      session?.role === 'pharma' ||
      session?.role === 'pharma_active' ||
      session?.role === 'pharma_pending');

  const isSuperAdminUser =
    !isClientUser &&
    Boolean(
      localStorage.getItem('super_admin_token') ||
        localStorage.getItem('is_super_admin') === 'true'
    );

  // Active Pharmacie & Role Resolver
  const activePharma = isPharmaUser
    ? pharmacies.find((p) => p.id === activePharmaId)
    : undefined;

  // Auto-aligne activePharmaId vers une vraie pharmacie Supabase (uniquement en session pharmacien)
  useEffect(() => {
    if (!isPharmaUser || pharmacies.length === 0) return;
    const isMatched = pharmacies.some((p) => p.id === activePharmaId);
    if (!isMatched) {
      const sess = getSession();
      const bySessionId = sess?.pharmaId
        ? pharmacies.find((p) => p.id === sess.pharmaId)
        : undefined;
      const byEmail = sess?.email
        ? pharmacies.find(
            (p) =>
              p.email_pro &&
              p.email_pro.toLowerCase() === sess.email?.toLowerCase()
          )
        : undefined;
      const resolved = bySessionId || byEmail;
      if (resolved?.id) {
        setActivePharmaId(resolved.id);
        localStorage.setItem('pharma_id', resolved.id);
        localStorage.setItem('efa_active_pharma_id', resolved.id);
      }
    }
  }, [isPharmaUser, pharmacies, activePharmaId]);

  const userRole: 'client' | 'pharma' | 'pharma_active' | 'pharma_pending' =
    isClientUser
      ? 'client'
      : session?.role === 'pharma_pending'
      ? 'pharma_pending'
      : isPharmaUser
      ? 'pharma_active'
      : 'client';

  // Hook global de suivi des conversations non lues avec alertes sonores et haptiques
  const { unreadCount } = useUnreadConversations(userRole, activePharmaId);

  // Auto-nettoyage des messages et photos de plus de 24h (cycle auto-delete 24h)
  useEffect(() => {
    cleanExpiredMessages();
    const interval = setInterval(() => {
      cleanExpiredMessages();
    }, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // Sync route on browser navigation & hash (HashRouter)
  useEffect(() => {
    const handlePopState = () => {
      const active = getRouteFromLocation();
      if (active.startsWith('/chat/')) {
        const id = active.replace('/chat/', '');
        setChatPharmaId(id);
      }
      setCurrentPath(active);
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    handlePopState();

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  // Initial load from Supabase & Subscribe to store updates
  useEffect(() => {
    bootstrapStoreFromSupabase().catch(() => {});

    const unsubscribe = subscribeToStore(() => {
      setPharmacies(loadAllPharmaciesWithPending());
      setBootstrapStatus(getBootstrapStatus());
    });
    return () => unsubscribe();
  }, []);

  // 3. GLOBAL RESPONSIVE : Body overflow-hidden sur page chat, overflow-auto ailleurs
  useEffect(() => {
    if (currentPath.startsWith('/chat')) {
      document.body.classList.add('overflow-hidden');
      document.body.classList.remove('overflow-auto');
    } else {
      document.body.classList.remove('overflow-hidden');
      document.body.classList.add('overflow-auto');
    }
    return () => {
      document.body.classList.remove('overflow-hidden');
      document.body.classList.add('overflow-auto');
    };
  }, [currentPath]);

  // 3. SECURITE : Routes pharmacien protégées : redirige vers /pharma/login si rôle invalide ou non connecté
  useEffect(() => {
    const isStatsRoute =
      currentPath === '/pharma/stats' ||
      currentPath === '/stats' ||
      currentPath === '/statistiques';

    const isPharmaRestrictedRoute =
      currentPath === '/ajouter-pharmacie' ||
      currentPath === '/pro' ||
      currentPath === '/dashboard' ||
      currentPath === '/pharma/dashboard' ||
      currentPath === '/dashboard-pharma' ||
      currentPath === '/inbox' ||
      currentPath === '/abonnement' ||
      currentPath === '/abonnements' ||
      currentPath === '/qr' ||
      currentPath === '/profil';

    if (isPharmaRestrictedRoute && !isPharmaUser) {
      navigateTo('/pharma/login');
    } else if (isStatsRoute && (isClientUser || (!isPharmaUser && !isSuperAdminUser))) {
      navigateTo(isClientUser ? '/client' : '/pharma/login');
    }
  }, [currentPath, isClientUser, isPharmaUser, isSuperAdminUser]);

  // SECURITE : /enregistrer-pharmacie bloqué si pas de token paiement 25k valide (redirect /paiement-inscription)
  useEffect(() => {
    const isEnregistrerRoute =
      currentPath === '/enregistrer-pharmacie' ||
      currentPath === '/Enregistrer-pharmacie';

    if (isEnregistrerRoute && !hasValidRegistrationPaymentToken()) {
      navigateTo('/paiement-inscription?reason=token_required');
    }
  }, [currentPath]);

  // SECURITE : /admin et /admin/pharmacies accessible aux administrateurs (redirection vers /super/admin si non connecté)
  useEffect(() => {
    const isAdminRoute =
      currentPath === '/admin' ||
      currentPath === '/admin/pharmacies';

    if (isAdminRoute && !isSuperAdminUser) {
      navigateTo('/super/admin');
    }
  }, [currentPath, isSuperAdminUser]);

  // SECURITE CLIENT : Accès non libre, Nom + Numéro obligatoires.
  useEffect(() => {
    const isClientRoute = currentPath === '/client';
    if (isClientRoute && !isPharmaUser) {
      const hasClientData = Boolean(
        localStorage.getItem('efa_client_nom') && localStorage.getItem('efa_client_whatsapp')
      );
      if (!hasClientData) {
        navigateTo('/client/login');
      }
    }
  }, [currentPath, isPharmaUser]);

  // AUTO REDIRECTION AU DÉMARRAGE (useEffect)
  useEffect(() => {
    const activeRoute = getRouteFromLocation();
    // Ne jamais auto-rediriger si l'utilisateur accède directement à Super Admin (/super/admin ou /efa-admin) ou aux pages publiques
    if (
      isSuperAdminRoute(activeRoute) ||
      activeRoute === '/client/login' ||
      activeRoute === '/pharma/login' ||
      activeRoute === '/login' ||
      activeRoute === '/connexion' ||
      activeRoute === '/enregistrer-pharmacie' ||
      activeRoute === '/paiement-inscription' ||
      activeRoute.startsWith('/chat/')
    ) {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const isFirstConfirm = params.get('first') === 'true';
    const hash = window.location.hash;
    const hasAuthToken =
      hash.includes('access_token') || hash.includes('type=signup');
    const path = window.location.pathname || '/';

    // A. Si redirection depuis email avec ?first=true ou access token
    if (isFirstConfirm || hasAuthToken || path === '/pharma/dashboard') {
      const targetPharmaId =
        localStorage.getItem('pharma_id') ||
        localStorage.getItem('efa_active_pharma_id') ||
        'pharma-1';

      localStorage.setItem('role', 'pharma');
      localStorage.setItem('efa_garde_role', 'pharma');
      localStorage.setItem('pharma_id', targetPharmaId);

      const targetPharma = pharmacies.find((p) => p.id === targetPharmaId);

      const newSession = {
        role: 'pharma_active' as const,
        pharmaId: targetPharmaId,
        pharmacieNom: targetPharma?.nom || 'Pharmacie de Garde',
        createdAt: new Date().toISOString(),
      };

      setSession(newSession);
      setLocalSession(newSession);
      setActivePharmaId(targetPharmaId);
      setShowWelcomeModal(false);
      navigateTo('/pharma/dashboard');
      return;
    }

    // B. Vérification du rôle stocké
    const storedRole =
      localStorage.getItem('efa_garde_role') || localStorage.getItem('role');

    if (storedRole === 'client') {
      if (path === '/' || path === '' || activeRoute === '/') {
        navigateTo('/client');
      }
    } else if (storedRole === 'pharma') {
      const activeSess = getSession();
      if (
        activeSess &&
        (activeSess.role === 'pharma' ||
          activeSess.role === 'pharma_active') &&
        activeSess.pharmaId
      ) {
        if (path === '/' || path === '' || activeRoute === '/') {
          navigateTo('/pharma/dashboard');
        }
      } else {
        if (path === '/' || path === '' || activeRoute === '/') {
          navigateTo('/pharma/dashboard');
        }
      }
    } else {
      // Aucun rôle existant -> Affichage du Welcome Modal uniquement sur la page d'accueil
      if (activeRoute === '/' || activeRoute === '/client' || activeRoute === '/home') {
        setShowWelcomeModal(true);
      }
    }
  }, []);

  const handleSelectActivePharma = (id: string) => {
    setActivePharmaId(id);
    localStorage.setItem('pharma_id', id);
    localStorage.setItem('efa_active_pharma_id', id);
  };

  const handleLogout = () => {
    clearSession();
    setLocalSession(null);
    localStorage.removeItem('role');
    localStorage.removeItem('efa_garde_role');
    localStorage.removeItem('pharma_id');
    setShowWelcomeModal(true);
    navigateTo('/');
  };

  // 0. LEGAL CONSENT ACCEPTED (Premier Lancement)
  const handleLegalConsentAccepted = () => {
    setShowLegalConsent(false);
    const existingNom = localStorage.getItem('efa_client_nom');
    const existingPhone = localStorage.getItem('efa_client_whatsapp');
    const storedRole =
      localStorage.getItem('efa_garde_role') || localStorage.getItem('role');

    if (storedRole === 'client' && existingNom && existingPhone) {
      setShowWelcomeModal(false);
      navigateTo('/client');
    } else if (storedRole === 'pharma') {
      setShowWelcomeModal(false);
      navigateTo('/pharma/dashboard');
    } else {
      setShowWelcomeModal(true);
    }
  };

  // 1. WELCOME MODAL ACTIONS
  const handleWelcomeSelectClient = () => {
    setShowWelcomeModal(false);
    const existingNom = localStorage.getItem('efa_client_nom');
    const existingPhone = localStorage.getItem('efa_client_whatsapp');

    if (existingNom && existingPhone) {
      // Déjà inscrit : entrée directe sans ressaisir
      localStorage.removeItem('pharma_id');
      localStorage.removeItem('efa_active_pharma_id');
      localStorage.removeItem('is_super_admin');
      localStorage.removeItem('super_admin_token');
      localStorage.setItem('role', 'client');
      localStorage.setItem('efa_garde_role', 'client');
      const s = {
        role: 'client' as const,
        phone: existingPhone,
        pharmacieNom: existingNom,
        createdAt: new Date().toISOString(),
      };
      setSession(s);
      setLocalSession(s);
      navigateTo('/client');
    } else {
      // Premier accès client : formulaire d'inscription Nom + WhatsApp
      navigateTo('/client/login');
    }
  };

  const handleWelcomeSelectPharma = () => {
    setShowWelcomeModal(false);
    navigateTo('/pharma/login');
  };

  const handleAuthPharmaSuccess = (pharmaId: string) => {
    localStorage.setItem('role', 'pharma');
    localStorage.setItem('efa_garde_role', 'pharma');
    localStorage.setItem('pharma_id', pharmaId);
    localStorage.setItem('efa_active_pharma_id', pharmaId);

    const s = getSession();
    setLocalSession(s);
    setActivePharmaId(pharmaId);
    setShowWelcomeModal(false);
    navigateTo('/pharma/dashboard');
  };

  const appOpenedLoggedRef = useRef(false);
  if (!showSplash && !appOpenedLoggedRef.current) {
    appOpenedLoggedRef.current = true;
    console.log('APP OUVERTE');
  }

  // 1. SPLASH SCREEN: Logo centré sur fond blanc, 1.8s
  if (showSplash) {
    return (
      <Splash
        duration={1800}
        onComplete={() => {
          if (!appOpenedLoggedRef.current) {
            appOpenedLoggedRef.current = true;
            console.log('APP OUVERTE');
          }
          setShowSplash(false);
          const activeRoute = getRouteFromLocation();
          if (
            isSuperAdminRoute(activeRoute) ||
            activeRoute === '/pharma/login' ||
            activeRoute === '/login' ||
            activeRoute === '/connexion' ||
            activeRoute === '/enregistrer-pharmacie' ||
            activeRoute === '/paiement-inscription' ||
            activeRoute.startsWith('/chat/')
          ) {
            return;
          }

          const storedRole =
            localStorage.getItem('efa_garde_role') ||
            localStorage.getItem('role');
          const activeSession = getSession();
          setLocalSession(activeSession);

          const params = new URLSearchParams(window.location.search);
          if (params.get('first') === 'true') {
            navigateTo('/pharma/dashboard');
            return;
          }

          if (storedRole === 'pharma') {
            if (activeSession?.pharmaId) {
              setActivePharmaId(activeSession.pharmaId);
            }
            if (activeRoute === '/' || activeRoute === '') {
              navigateTo('/pharma/dashboard');
            }
          } else if (storedRole === 'client') {
            if (activeRoute === '/' || activeRoute === '') {
              navigateTo('/client');
            }
          } else {
            if (activeRoute === '/' || activeRoute === '/client' || activeRoute === '/home') {
              setShowWelcomeModal(true);
            }
          }
        }}
      />
    );
  }

  // Routes Super Admin (/super/admin et /efa-admin) : 100% publiques, login géré en interne par SuperAdminPage
  if (isSuperAdminRoute(currentPath)) {
    return (
      <SuperAdminPage
        onBackToMap={() => navigateTo('/home')}
        onNavigateToLogin={() => navigateTo('/pharma/login')}
      />
    );
  }

  // Route Content Resolver
  let content = null;
  if (
    currentPath === '/' ||
    currentPath === '/home' ||
    currentPath === '/carte' ||
    currentPath === '/client' ||
    currentPath === '/map'
  ) {
    content = (
      <Map
        pharmacies={pharmacies}
        onOpenChat={(id) => navigateTo(`/chat/${id}`)}
        onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
      />
    );
  } else if (currentPath === '/ajouter-pharmacie') {
    // 3. SECURITE : Route /ajouter-pharmacie : bloque si role != pharmacien valide (redirect /home)
    if (!isPharmaUser) {
      setTimeout(() => navigateTo('/home'), 0);
      content = (
        <Map
          pharmacies={pharmacies}
          onOpenChat={(id) => navigateTo(`/chat/${id}`)}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    } else {
      content = (
        <PharmacienRegisterPage
          onSuccess={() => {
            setPharmacies(loadAllPharmaciesWithPending());
            navigateTo('/pharma/dashboard');
          }}
          onNavigateToLogin={() => navigateTo('/pharma/dashboard')}
          onNavigateToPayment={() => navigateTo('/paiement-inscription')}
          onBackToMap={() => navigateTo('/pharma/dashboard')}
        />
      );
    }
  } else if (
    currentPath.startsWith('/paiement-inscription') ||
    currentPath === '/paiement'
  ) {
    // PAGE PAIEMENT 25.000F : Enregistrement Officine Lomé - 25.000 FCFA
    content = (
      <PaiementInscriptionPage
        onSuccess={() => {
          navigateTo('/enregistrer-pharmacie');
        }}
        onBackToLogin={() => navigateTo('/pharma/login')}
      />
    );
  } else if (
    currentPath === '/enregistrer-pharmacie' ||
    currentPath === '/Enregistrer-pharmacie'
  ) {
    // FORMULAIRE ENREGISTRER PHARMACIE : vérifie token 25k
    // Si pas de token paiement => bloqué, redirect /paiement-inscription
    if (!hasValidRegistrationPaymentToken()) {
      setTimeout(() => navigateTo('/paiement-inscription?reason=token_required'), 0);
      content = (
        <PaiementInscriptionPage
          onSuccess={() => {
            navigateTo('/enregistrer-pharmacie');
          }}
          onBackToLogin={() => navigateTo('/pharma/login')}
        />
      );
    } else {
      content = (
        <PharmacienRegisterPage
          onSuccess={() => {
            setPharmacies(loadAllPharmaciesWithPending());
          }}
          onNavigateToLogin={() => navigateTo('/pharma/login')}
          onNavigateToPayment={() => navigateTo('/paiement-inscription')}
          onBackToMap={() => navigateTo('/home')}
        />
      );
    }
  } else if (currentPath === '/pro' || currentPath === '/dashboard') {
    if (isPharmaUser) {
      content = (
        <DashboardPharma
          onNavigate={(tab) => {
            const clean = tab.startsWith('/') ? tab : `/${tab}`;
            navigateTo(clean === '/dashboard' ? '/pharma/dashboard' : clean);
          }}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    } else {
      setTimeout(() => navigateTo('/home'), 0);
      content = (
        <Map
          pharmacies={pharmacies}
          onOpenChat={(id) => navigateTo(`/chat/${id}`)}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    }
  } else if (isSuperAdminRoute(currentPath)) {
    content = (
      <SuperAdminPage
        onBackToMap={() => navigateTo('/home')}
        onNavigateToLogin={() => navigateTo('/pharma/login')}
        onNavigateToStats={() => navigateTo('/statistiques')}
      />
    );
  } else if (currentPath === '/admin' || currentPath === '/admin/pharmacies') {
    if (isSuperAdminUser) {
      content = (
        <AdminPharmaciesPage
          onBackToMap={() => navigateTo('/home')}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    } else {
      setTimeout(() => navigateTo('/super/admin'), 0);
      content = (
        <SuperAdminPage
          onBackToMap={() => navigateTo('/home')}
          onNavigateToLogin={() => navigateTo('/pharma/login')}
          onNavigateToStats={() => navigateTo('/statistiques')}
        />
      );
    }
  } else if (
    currentPath === '/client/login' ||
    currentPath === '/client-login' ||
    currentPath === '/auth/client'
  ) {
    content = (
      <AuthClient
        onSuccess={() => {
          const s = getSession();
          setLocalSession(s);
          navigateTo('/client');
        }}
        onBackToRoles={() => {
          setShowWelcomeModal(true);
          navigateTo('/');
        }}
      />
    );
  } else if (
    currentPath === '/pharma/login' ||
    currentPath === '/login' ||
    currentPath === '/connexion'
  ) {
    content = (
      <PharmacienLoginPage
        onSuccess={handleAuthPharmaSuccess}
        onBackToMap={() => navigateTo('/home')}
        onNavigateToRegister={() =>
          navigateTo('/paiement-inscription?plan=enregistrement_lome')
        }
      />
    );
  } else if (
    currentPath === '/pharma/dashboard' ||
    currentPath === '/dashboard-pharma'
  ) {
    if (isPharmaUser) {
      content = (
        <DashboardPharma
          onNavigate={(tab) => {
            const clean = tab.startsWith('/') ? tab : `/${tab}`;
            navigateTo(clean === '/dashboard' ? '/pharma/dashboard' : clean);
          }}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    } else {
      setTimeout(() => navigateTo('/pharma/login'), 0);
      content = (
        <PharmacienLoginPage
          onSuccess={handleAuthPharmaSuccess}
          onBackToMap={() => navigateTo('/home')}
          onNavigateToRegister={() =>
            navigateTo('/paiement-inscription?plan=enregistrement_lome')
          }
        />
      );
    }
  } else if (
    currentPath === '/pub' ||
    currentPath === '/app-mobile' ||
    currentPath === '/download'
  ) {
    content = <EspacePubPage onBackToMap={() => navigateTo('/client')} />;
  } else if (currentPath.startsWith('/chat')) {
    content = (
      <ClientChatPage
        key={chatPharmaId}
        pharmacieId={chatPharmaId}
        pharmacies={pharmacies}
        onBack={() => navigateTo('/client')}
      />
    );
  } else if (currentPath === '/inbox') {
    if (isPharmaUser) {
      content = (
        <PharmaInboxPage
          pharmacies={pharmacies}
          activePharmaId={activePharmaId}
          onSelectActivePharma={handleSelectActivePharma}
        />
      );
    } else {
      setTimeout(() => navigateTo('/pharma/login'), 0);
      content = (
        <PharmacienLoginPage
          onSuccess={handleAuthPharmaSuccess}
          onBackToMap={() => navigateTo('/home')}
          onNavigateToRegister={() =>
            navigateTo('/paiement-inscription?plan=enregistrement_lome')
          }
        />
      );
    }
  } else if (currentPath === '/abonnement' || currentPath === '/abonnements') {
    if (isPharmaUser) {
      content = (
        <SubscriptionPage
          pharmacies={pharmacies}
          activePharmaId={activePharmaId}
          onSelectActivePharma={handleSelectActivePharma}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    } else {
      setTimeout(() => navigateTo('/pharma/login'), 0);
      content = (
        <PharmacienLoginPage
          onSuccess={handleAuthPharmaSuccess}
          onBackToMap={() => navigateTo('/home')}
          onNavigateToRegister={() =>
            navigateTo('/paiement-inscription?plan=enregistrement_lome')
          }
        />
      );
    }
  } else if (
    currentPath === '/pharma/stats' ||
    currentPath === '/stats' ||
    currentPath === '/statistiques'
  ) {
    if (!isClientUser && (isPharmaUser || isSuperAdminUser)) {
      content = (
        <PharmaStatsPage
          pharmacies={pharmacies}
          activePharmaId={activePharmaId}
          onSelectActivePharma={handleSelectActivePharma}
          onNavigate={navigateTo}
        />
      );
    } else if (isClientUser) {
      setTimeout(() => navigateTo('/client'), 0);
      content = (
        <Map
          pharmacies={pharmacies}
          onOpenChat={(id) => navigateTo(`/chat/${id}`)}
          onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
        />
      );
    } else {
      setTimeout(() => navigateTo('/pharma/login'), 0);
      content = (
        <PharmacienLoginPage
          onSuccess={handleAuthPharmaSuccess}
          onBackToMap={() => navigateTo('/home')}
          onNavigateToRegister={() =>
            navigateTo('/paiement-inscription?plan=enregistrement_lome')
          }
        />
      );
    }
  } else if (currentPath === '/qr') {
    if (isPharmaUser) {
      content = (
        <QrPage
          pharmacies={pharmacies}
          activePharmaId={activePharmaId}
          onSelectActivePharma={handleSelectActivePharma}
          onNavigate={(tab) => navigateTo(`/${tab}`)}
        />
      );
    } else {
      setTimeout(() => navigateTo('/pharma/login'), 0);
      content = (
        <PharmacienLoginPage
          onSuccess={handleAuthPharmaSuccess}
          onBackToMap={() => navigateTo('/home')}
          onNavigateToRegister={() =>
            navigateTo('/paiement-inscription?plan=enregistrement_lome')
          }
        />
      );
    }
  } else if (currentPath === '/profil') {
    if (isPharmaUser) {
      content = (
        <ProfilePage
          pharmacies={pharmacies}
          activePharmaId={activePharmaId}
          onNavigate={navigateTo}
          onLogout={handleLogout}
        />
      );
    } else {
      setTimeout(() => navigateTo('/pharma/login'), 0);
      content = (
        <PharmacienLoginPage
          onSuccess={handleAuthPharmaSuccess}
          onBackToMap={() => navigateTo('/home')}
          onNavigateToRegister={() =>
            navigateTo('/paiement-inscription?plan=enregistrement_lome')
          }
        />
      );
    }
  } else {
    content = (
      <Map
        pharmacies={pharmacies}
        onOpenChat={(id) => navigateTo(`/chat/${id}`)}
        onRefresh={() => setPharmacies(loadAllPharmaciesWithPending())}
      />
    );
  }

  // Fullscreen WhatsApp chat mode (100dvh)
  const isChatRoute = currentPath.startsWith('/chat');
  if (isChatRoute) {
    return (
      <div className="h-[100dvh] w-full bg-[#0b141a] text-slate-100 flex flex-col overflow-hidden">
        {content}
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen bg-slate-950 text-slate-100 flex font-sans antialiased ${
        currentPath === '/inbox' ? 'h-screen max-h-screen overflow-hidden' : ''
      }`}
    >
      {/* Desktop Sidebar (Role Filtered) */}
      <Sidebar
        role={userRole}
        currentPath={currentPath}
        onNavigate={navigateTo}
        onLogout={handleLogout}
        unreadCount={unreadCount}
      />

      {/* Main App Container */}
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          currentPath === '/inbox' ? 'h-full max-h-full overflow-hidden' : ''
        }`}
      >
        {/* Top Header: Logo petit à gauche + EFA GARDE */}
        <header className="sticky top-0 z-[800] bg-slate-900/95 backdrop-blur-md border-b border-slate-800 shadow-md w-full overflow-x-hidden">
          <div className="w-full max-w-7xl mx-auto px-2.5 sm:px-6 h-16 flex items-center justify-between gap-2 overflow-x-hidden">
            {/* Header Brand */}
            <div
              onClick={() =>
                navigateTo(
                  userRole === 'client' ? '/client' : '/pharma/dashboard'
                )
              }
              className="flex items-center gap-2 sm:gap-3 cursor-pointer select-none group min-w-0 shrink"
            >
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white p-1 flex items-center justify-center shadow-md shadow-blue-900/40 group-hover:scale-105 transition-transform border border-slate-200 shrink-0">
                <Logo className="w-full h-full" variant="blue" />
              </div>
              <div className="min-w-0 truncate">
                <div className="text-sm sm:text-lg font-black tracking-tight text-white flex items-center gap-1 sm:gap-1.5 truncate">
                  EFA GARDE
                  <span className="text-[9px] sm:text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-[#0b5cb5]/20 text-[#3b82f6] border border-[#0b5cb5]/30">
                    LOMÉ
                  </span>
                </div>
                <div className="text-[9px] sm:text-[10px] text-slate-400 font-medium truncate">
                  {userRole === 'client'
                    ? 'Pharmacies de Garde 24/7'
                    : 'Espace Pharmacien'}
                </div>
              </div>
            </div>

            {/* Right Tools */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Bouton PWA Installer l'application (masqué si déjà installée) */}
              <PWAInstallButton />

              {/* BOUTON STATISTIQUES PHARMA - STRICTEMENT PHARMACIEN */}
              {isPharmaUser && (
                <button
                  type="button"
                  onClick={() => navigateTo('/statistiques')}
                  className={`flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 shrink-0 ${
                    currentPath === '/statistiques' ||
                    currentPath === '/pharma/stats' ||
                    currentPath === '/stats'
                      ? 'bg-[#0A3D8F] text-white border-blue-400'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border-slate-700'
                  }`}
                  title="Consulter les statistiques de fréquentation"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-blue-400" />
                  <span className="hidden sm:inline">Stats</span>
                </button>
              )}

              {/* Statut de garde actif si pharmacie connectée */}
              {isPharmaUser && activePharma && (
                <div
                  onClick={() => navigateTo('/pharma/dashboard')}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-all shrink-0 ${
                    activePharma.is_online
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                  title="Gérer le statut de garde"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      activePharma.is_online
                        ? 'bg-emerald-400 animate-pulse'
                        : 'bg-slate-500'
                    }`}
                  />
                  <span className="text-[10px] sm:text-xs uppercase font-extrabold">
                    {activePharma.is_online ? 'ON' : 'OFF'}
                  </span>
                </div>
              )}

              {/* Bouton DECONNEXION TOUJOURS VISIBLE en haut à droite mobile */}
              {isPharmaUser && (
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-xl bg-red-600/20 hover:bg-red-600/30 text-red-300 hover:text-white border border-red-500/40 text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 shrink-0"
                  title="Déconnexion Pharmacien"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="text-[11px] sm:text-xs">Quitter</span>
                </button>
              )}

              {/* CÔTÉ CLIENT : Aucun bouton profil (supprimé) */}
            </div>
          </div>
        </header>

        {/* Main Content Area */}
        <main
          className={`flex-1 w-full ${
            currentPath === '/inbox'
              ? 'h-[calc(100vh-4rem)] flex flex-col min-h-0 overflow-hidden pb-14 md:pb-0'
              : 'overflow-x-hidden'
          }`}
        >
          {bootstrapStatus === 'timeout' && (
            <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-3">
              <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md">
                <span className="text-xs sm:text-sm font-semibold">
                  Délai de chargement dépassé (10s). Vérifiez votre connexion et cliquez sur Réessayer.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsRetryingBootstrap(true);
                    retryBootstrapStoreFromSupabase().finally(() =>
                      setIsRetryingBootstrap(false)
                    );
                  }}
                  disabled={isRetryingBootstrap}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {isRetryingBootstrap ? 'Chargement...' : 'Réessayer'}
                </button>
              </div>
            </div>
          )}
          {content}
        </main>
      </div>

      {/* MOBILE BOTTOM NAVIGATION */}
      <BottomNav
        role={userRole}
        currentPath={currentPath}
        onNavigate={navigateTo}
        unreadCount={unreadCount}
      />

      {/* 1. LEGAL ONBOARDING PREMIER LANCEMENT (Écran bloquant avant d'accéder à la carte) */}
      <LegalOnboardingModal
        isOpen={showLegalConsent && !isSuperAdminRoute(currentPath)}
        onConsentAccepted={handleLegalConsentAccepted}
      />

      {/* 2. WELCOME MODAL CHOIX RÔLE (Si consent déjà donné et rôle non défini) */}
      <WelcomeModal
        isOpen={
          showWelcomeModal &&
          !showLegalConsent &&
          !isSuperAdminRoute(currentPath) &&
          currentPath !== '/pharma/login' &&
          currentPath !== '/login'
        }
        onSelectClient={handleWelcomeSelectClient}
        onSelectPharma={handleWelcomeSelectPharma}
      />
      {/* Indicateur mode hors ligne */}
      <OfflineIndicator />
    </div>
  );
}
