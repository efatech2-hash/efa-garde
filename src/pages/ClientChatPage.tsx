import React, { useState, useEffect, useRef } from 'react';
import { Pharmacie, Message, Conversation } from '../types';
import {
  getOrCreateConversation,
  resolveOrCreateConversation,
  loadMessages,
  addMessage,
  subscribeToStore,
  trackPresence,
  cleanExpiredMessages,
  uploadMediaToSupabase,
  isMessageExpired,
  blockConversation,
  unblockConversation,
  markConversationAsRead,
  loadConversations,
  fetchMessages,
  fetchClients,
  getOrCreateClientId,
  resolveClientUuid,
  isValidUuid,
  canPharmacyUseChat,
  refreshChatAndGardes,
  subscribeChatError,
  isOwnPharmacy,
  isSelfChatAttempt,
  recordClientContact,
  fetchPharmacyById,
  isPharmacyChatSubscriptionActive,
} from '../services/store';
import { playNotificationSound } from '../services/sound';
import { compressChatImage } from '../utils/imageCompressor';
import {
  Send,
  ArrowLeft,
  Phone,
  Mic,
  Paperclip,
  Camera,
  CheckCheck,
  Play,
  Pause,
  X,
  Trash2,
  Image as ImageIcon,
  ShieldCheck,
  Clock,
  Sparkles,
  MapPin,
  Info,
  AlertCircle,
  MoreVertical,
  Ban,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';

interface ClientChatPageProps {
  pharmacieId: string;
  pharmacies: Pharmacie[];
  onBack: () => void;
}

function makeOptimisticUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Audio Player component for WhatsApp audio bubbles
const AudioBubblePlayer: React.FC<{ mediaUrl: string; duration?: number; isMe: boolean }> = ({
  mediaUrl,
  duration,
  isMe,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(duration || 0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = new Audio(mediaUrl);
    audioRef.current = audio;

    const handleLoadedMetadata = () => {
      if (!isNaN(audio.duration) && audio.duration !== Infinity) {
        setAudioDuration(Math.round(audio.duration));
      }
    };

    const handleTimeUpdate = () => {
      setCurrentTime(Math.round(audio.currentTime));
    };

    const handleEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audioRef.current = null;
    };
  }, [mediaUrl]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => {
        setIsPlaying(true);
      }).catch((err) => {
        console.warn('Erreur lecture audio:', err);
      });
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className="flex items-center gap-2.5 py-1 min-w-[200px] sm:min-w-[240px]">
      <button
        onClick={togglePlay}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer shadow-sm transition-transform active:scale-95 ${
          isMe ? 'bg-white text-[#0A3D8F] hover:bg-blue-50' : 'bg-[#0A3D8F] text-white hover:bg-[#082e6d]'
        }`}
        title={isPlaying ? 'Pause' : 'Écouter'}
      >
        {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
      </button>

      <div className="flex-1 flex flex-col justify-center gap-1">
        <input
          type="range"
          min="0"
          max={audioDuration || 1}
          value={currentTime}
          onChange={handleSeek}
          className={`w-full h-1.5 rounded-lg appearance-none cursor-pointer ${
            isMe ? 'bg-blue-300 accent-white' : 'bg-gray-300 accent-[#0A3D8F]'
          }`}
        />
        <div className={`flex items-center justify-between text-[10px] font-medium ${
          isMe ? 'text-blue-100' : 'text-gray-500'
        }`}>
          <span>{formatTime(currentTime)}</span>
          <div className="flex items-center gap-1">
            <Mic className={`w-3 h-3 ${isMe ? 'text-blue-200' : 'text-[#0A3D8F]'}`} />
            <span>{formatTime(audioDuration)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ClientChatPage: React.FC<ClientChatPageProps> = ({
  pharmacieId,
  pharmacies,
  onBack,
}) => {
  const propPharmacy = pharmacies.find((p) => p.id === pharmacieId) || null;
  const [fetchedPharma, setFetchedPharma] = useState<Pharmacie | null>(null);
  const [isLoadingPharma, setIsLoadingPharma] = useState<boolean>(
    () => !propPharmacy && Boolean(pharmacieId)
  );
  const pharmacy =
    propPharmacy ||
    (fetchedPharma && fetchedPharma.id === pharmacieId ? fetchedPharma : null);
  const isPharmaSubActive = isPharmacyChatSubscriptionActive(pharmacy);
  const canClientChat = canPharmacyUseChat(pharmacy);

  // Persistent client ID (auth.users.id si connecté, sinon UUID v4 invité)
  const [clientId, setClientId] = useState<string>(() => getOrCreateClientId());
  const pharmacyOwnerUserId = pharmacy
    ? (pharmacy as any).owner_user_id || (pharmacy as any).user_id || pharmacy.id
    : undefined;
  const isSelfPharma = Boolean(
    pharmacy &&
      (isOwnPharmacy(pharmacy, pharmacy.id) ||
        isSelfChatAttempt(clientId, pharmacy.id, pharmacyOwnerUserId, 'client'))
  );
  const [selfChatBlocked, setSelfChatBlocked] = useState(false);

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pharmaOnline, setPharmaOnline] = useState(pharmacy ? pharmacy.is_online : false);
  const [showInfoBanner, setShowInfoBanner] = useState(false);

  // Audio Recording State (MediaRecorder API)
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micPermissionError, setMicPermissionError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const isHoldingRecordRef = useRef<boolean>(false);

  // Photo / Camera Preview State
  const [pendingPhoto, setPendingPhoto] = useState<{
    file: File;
    previewUrl: string;
    caption: string;
  } | null>(null);
  const [fullViewImageUrl, setFullViewImageUrl] = useState<string | null>(null);

  // Toast permission error state ("Autorisez micro/galerie/GPS")
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);

  const showToast = (msg: string = 'Autorisez micro/galerie/GPS') => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 5000);
  };

  // State pour blocage & signalement anti-harcèlement
  const [showOptionsDropdown, setShowOptionsDropdown] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [blockMode, setBlockMode] = useState<'block' | 'report'>('block');
  const [blockReason, setBlockReason] = useState<string>('Spam');
  const [blockDescription, setBlockDescription] = useState<string>('');

  // Refs for elements
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const prevMessagesCountRef = useRef(0);

  const pharmaciesRef = useRef(pharmacies);
  pharmaciesRef.current = pharmacies;

  // Auto clean 24H execution on mount + résoudre UUID réel (auth.users.id) + écouter erreurs INSERT chat
  useEffect(() => {
    cleanExpiredMessages();
    fetchClients().catch(() => {});
    resolveClientUuid()
      .then((uid) => {
        if (isValidUuid(uid)) {
          setClientId((prev) => (prev === uid ? prev : uid));
        }
      })
      .catch(() => {});
    return subscribeChatError((errMsg) => {
      showToast(errMsg);
    });
  }, []);

  const handleManualRefresh = async () => {
    if (!pharmacy || isRefreshing) return;
    setIsRefreshing(true);
    try {
      const pharmacyUserId =
        (pharmacy as any).owner_user_id ||
        (pharmacy as any).user_id ||
        pharmacy.id;
      const res = await refreshChatAndGardes({
        pharmacyId: pharmacy.id,
        clientId,
        pharmacyUserId,
        conversationId: conversation?.id,
      });
      if (conversation?.id) {
        setMessages(res.messages);
        prevMessagesCountRef.current = res.messages.length;
      }
      const updatedPharma = res.pharmacies.find((p) => p.id === pharmacy.id);
      if (updatedPharma) {
        setFetchedPharma(updatedPharma);
        setPharmaOnline(Boolean(updatedPharma.is_garde ?? updatedPharma.is_online));
      }
    } catch (err) {
      console.error('[EFA CHAT] Erreur rafraîchissement client:', err);
      showToast('Erreur lors du rafraîchissement');
    } finally {
      setIsRefreshing(false);
    }
  };

  // Charger la pharmacie exacte par ID si absente des props (AUCUN fallback sur pharmacies[0])
  useEffect(() => {
    setConversation(null);
    setMessages([]);
    prevMessagesCountRef.current = 0;

    if (!pharmacieId) {
      setFetchedPharma(null);
      setIsLoadingPharma(false);
      return;
    }
    if (propPharmacy) {
      setIsLoadingPharma(false);
      return;
    }

    let cancelled = false;
    setIsLoadingPharma(true);
    fetchPharmacyById(pharmacieId)
      .then((ph) => {
        if (!cancelled) {
          setFetchedPharma(ph);
          setIsLoadingPharma(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoadingPharma(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pharmacieId, propPharmacy?.id]);

  // Initialize & resolve unique shared conversation in Supabase
  useEffect(() => {
    if (!pharmacy?.id) return;
    const pharmacyUserId = (pharmacy as any).owner_user_id || (pharmacy as any).user_id || pharmacy.id;
    if (
      isOwnPharmacy(pharmacy, pharmacy.id) ||
      isSelfChatAttempt(clientId, pharmacy.id, pharmacyUserId, 'client')
    ) {
      setSelfChatBlocked(true);
      setConversation(null);
      setMessages([]);
      return;
    }

    const isGardeNow = Boolean(pharmacy.is_garde ?? pharmacy.is_online);
    setPharmaOnline(isGardeNow);
    if (!isGardeNow || !isPharmaSubActive) {
      setConversation(null);
      setMessages([]);
      return;
    }

    let cancelled = false;
    setSelfChatBlocked(false);

    // Création synchrone immédiate pour rendu instantané
    try {
      const localConv = getOrCreateConversation(clientId, pharmacy.id, pharmacyUserId);
      setConversation(localConv);
      markConversationAsRead(localConv.id, 'client', clientId);
      const localMsgs = loadMessages(localConv.id);
      setMessages(localMsgs);
      prevMessagesCountRef.current = localMsgs.length;
      setPharmaOnline(Boolean(pharmacy.is_garde ?? pharmacy.is_online));
    } catch (err: any) {
      if (String(err?.message || '').includes('auto-chat interdit')) {
        setSelfChatBlocked(true);
        setConversation(null);
        setMessages([]);
        return;
      }
    }

    // Résolution réciproque depuis Supabase (même conversation_id si déjà existante)
    resolveOrCreateConversation(clientId, pharmacy.id, pharmacyUserId)
      .then((resolvedConv) => {
        if (cancelled) return;
        setConversation(resolvedConv);
        return fetchMessages(resolvedConv.id);
      })
      .then((serverMsgs) => {
        if (cancelled || !serverMsgs) return;
        setMessages(serverMsgs);
        prevMessagesCountRef.current = serverMsgs.length;
      })
      .catch((err: any) => {
        if (cancelled) return;
        if (String(err?.message || '').includes('auto-chat interdit')) {
          setSelfChatBlocked(true);
          setConversation(null);
          setMessages([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pharmacy?.id, clientId, pharmacy?.is_garde, pharmacy?.is_online, isPharmaSubActive]);

  // Subscribe to changes (messages & status)
  useEffect(() => {
    const convId = conversation?.id;
    if (!convId) return;

    const unsubscribeStore = subscribeToStore(() => {
      const updated = loadMessages(convId);
      if (updated.length > prevMessagesCountRef.current) {
        const last = updated[updated.length - 1];
        if (last && last.sender === 'pharma') {
          playNotificationSound();
          markConversationAsRead(convId, 'client', clientId);
        }
      }
      prevMessagesCountRef.current = updated.length;
      setMessages(updated);

      // Rafraîchir l'état de blocage uniquement si modifié
      const curr = loadConversations().find((c) => c.id === convId);
      if (curr) {
        setConversation((prev) =>
          prev &&
          prev.id === curr.id &&
          prev.is_blocked === curr.is_blocked &&
          prev.blocked_by_type === curr.blocked_by_type
            ? prev
            : curr
        );
      }

      const currentPharma = pharmaciesRef.current.find((p) => p.id === pharmacieId);
      if (currentPharma) {
        setFetchedPharma(currentPharma);
        setPharmaOnline(Boolean(currentPharma.is_garde ?? currentPharma.is_online));
      }
    });

    const unsubscribePresence = trackPresence(
      {
        userId: clientId,
        role: 'client',
        pharmacieId: pharmacy?.id,
        onlineAt: new Date().toISOString(),
      },
      (users) => {
        const pharmaActive = users.some((u) => u.role === 'pharma' && u.pharmacieId === pharmacy?.id);
        if (pharmaActive && Boolean(pharmacy?.is_garde ?? pharmacy?.is_online)) {
          setPharmaOnline(true);
        }
      }
    );

    const poll = setInterval(() => {
      fetchMessages(convId)
        .then((serverMsgs) => {
          if (serverMsgs) {
            setMessages(serverMsgs);
            prevMessagesCountRef.current = serverMsgs.length;
          }
        })
        .catch(() => {});
    }, 12000);

    return () => {
      clearInterval(poll);
      unsubscribeStore();
      unsubscribePresence();
    };
  }, [conversation?.id, clientId, pharmacy?.id, pharmacieId]);

  // Actions de blocage et déblocage
  const handleOpenBlockModal = (mode: 'block' | 'report') => {
    setBlockMode(mode);
    setBlockReason('Spam');
    setBlockDescription('');
    setShowOptionsDropdown(false);
    setShowBlockModal(true);
  };

  const handleExecuteBlock = () => {
    if (!conversation) return;
    const isReport = blockMode === 'report';
    blockConversation(
      conversation.id,
      clientId,
      'client',
      isReport,
      { reason: blockReason, description: blockDescription.trim() }
    );
    setShowBlockModal(false);
    showToast(isReport ? 'Officine signalée et bloquée avec succès' : 'Officine bloquée');
    const allConvs = loadConversations();
    const updated = allConvs.find((c) => c.id === conversation.id);
    if (updated) setConversation(updated);
  };

  const handleUnblock = () => {
    if (!conversation) return;
    unblockConversation(conversation.id);
    showToast('Conversation débloquée');
    const allConvs = loadConversations();
    const updated = allConvs.find((c) => c.id === conversation.id);
    if (updated) setConversation(updated);
  };

  // Auto-scroll to bottom on messages count change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isRecording]);

  // Auto-grow textarea height
  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    const target = e.target;
    target.style.height = 'auto';
    target.style.height = `${Math.min(target.scrollHeight, 110)}px`;
  };

  // Send Text Message
  const handleSendText = async (textToSend?: string) => {
    if (isSelfPharma || selfChatBlocked) {
      showToast('Vous ne pouvez pas vous écrire à vous-même.');
      return;
    }
    const text = (textToSend !== undefined ? textToSend : inputText).trim();
    if (!text) return;

    if (!pharmacy?.id || !isValidUuid(pharmacy.id)) {
      showToast("Pharmacie introuvable ou identifiant invalide.");
      return;
    }

    if (!canClientChat) {
      showToast(
        !isPharmaSubActive
          ? 'Messagerie verrouillée : cette pharmacie est en mode Affichage Simple.'
          : "Cette pharmacie n'est pas de garde actuellement, vous ne pouvez pas lui écrire."
      );
      return;
    }

    setIsSending(true);
    try {
      let targetConv = conversation;
      if (!targetConv?.id || !isValidUuid(targetConv.id)) {
        targetConv = await resolveOrCreateConversation(
          clientId,
          pharmacy.id,
          pharmacyOwnerUserId
        );
        setConversation(targetConv);
      }

      if (targetConv.is_blocked) {
        if (targetConv.blocked_by_type === 'pharmacy') {
          showToast('Vous avez été bloqué par cette pharmacie.');
        } else {
          showToast('Vous avez bloqué cette conversation. Débloquez-la pour écrire.');
        }
        return;
      }

      const receiverUuid =
        targetConv.pharmacy_user_id && isValidUuid(targetConv.pharmacy_user_id)
          ? targetConv.pharmacy_user_id
          : pharmacy.id;

      addMessage(targetConv.id, 'client', text, {
        type: 'text',
        senderId: isValidUuid(clientId) ? clientId : undefined,
        receiverId: receiverUuid,
        pharmacyId: pharmacy.id,
        clientId: isValidUuid(clientId) ? clientId : undefined,
      });
      setInputText('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    } catch (err: any) {
      showToast(err?.message || 'Erreur envoi message');
    } finally {
      setIsSending(false);
    }
  };

  // Key press on textarea: Enter sends, Shift+Enter new line
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendText();
    }
  };

  // ==========================================
  // VOCAL / MediaRecorder API
  // ==========================================
  const startRecording = async () => {
    if (isSelfPharma || selfChatBlocked) {
      showToast('Vous ne pouvez pas vous écrire à vous-même.');
      return;
    }
    if (!canClientChat) {
      showToast("Cette pharmacie n'est pas de garde actuellement, vous ne pouvez pas lui écrire.");
      return;
    }
    setMicPermissionError(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMicPermissionError("L'enregistrement audio n'est pas supporté par votre navigateur.");
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.start(100);
      setIsRecording(true);
      setRecordingSeconds(0);

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err: unknown) {
      const errObj = err as { name?: string; message?: string };
      console.warn('Microphone permission info:', errObj?.name || errObj?.message || err);
      setIsRecording(false);
      isHoldingRecordRef.current = false;
      showToast('Autorisez micro/galerie/GPS');
    }
  };

  const stopAndSendRecording = () => {
    if (!mediaRecorderRef.current || !isRecording) return;

    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    const duration = recordingSeconds || 1;
    const recorder = mediaRecorderRef.current;

    recorder.onstop = async () => {
      try {
        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });

        // Libération des pistes audio du micro
        recorder.stream.getTracks().forEach((track) => track.stop());

        if (
          pharmacy?.id &&
          isValidUuid(pharmacy.id) &&
          audioBlob.size > 0 &&
          !isSelfPharma &&
          !selfChatBlocked &&
          canClientChat
        ) {
          setIsSending(true);
          let targetConv = conversation;
          if (!targetConv?.id || !isValidUuid(targetConv.id)) {
            targetConv = await resolveOrCreateConversation(
              clientId,
              pharmacy.id,
              pharmacyOwnerUserId
            );
            setConversation(targetConv);
          }
          // Envoi de l'audio vers Supabase Storage (avec fallback garanti en Data URL)
          const audioUrl = await uploadMediaToSupabase(audioBlob, 'audio');
          const receiverUuid =
            targetConv.pharmacy_user_id && isValidUuid(targetConv.pharmacy_user_id)
              ? targetConv.pharmacy_user_id
              : pharmacy.id;
          addMessage(targetConv.id, 'client', '🎤 Message vocal', {
            type: 'audio',
            media_url: audioUrl,
            audio_duration: duration,
            senderId: isValidUuid(clientId) ? clientId : undefined,
            receiverId: receiverUuid,
            pharmacyId: pharmacy.id,
            clientId: isValidUuid(clientId) ? clientId : undefined,
          });
          setIsSending(false);
        }
      } catch (err: any) {
        console.error('Erreur traitement audio:', err);
        if (err?.message) showToast(err.message);
        setIsSending(false);
      } finally {
        setIsRecording(false);
        setRecordingSeconds(0);
        mediaRecorderRef.current = null;
        isHoldingRecordRef.current = false;
      }
    };

    recorder.stop();
  };

  const cancelRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    if (mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.stream.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }

    setIsRecording(false);
    setRecordingSeconds(0);
    audioChunksRef.current = [];
    mediaRecorderRef.current = null;
    isHoldingRecordRef.current = false;
  };

  // Hold-to-record handlers (Press -> enregistre, Relâche -> envoie)
  const handleRecordMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isHoldingRecordRef.current = true;
    startRecording();
  };

  const handleRecordMouseUp = (e: React.MouseEvent) => {
    e.preventDefault();
    if (isHoldingRecordRef.current && isRecording) {
      stopAndSendRecording();
    }
  };

  const handleRecordTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    isHoldingRecordRef.current = true;
    startRecording();
  };

  const handleRecordTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    if (isHoldingRecordRef.current && isRecording) {
      stopAndSendRecording();
    }
  };

  // ==========================================
  // PHOTO & CAMERA HANDLERS (preview avant envoi)
  // ==========================================
  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];

    try {
      // 1. Validation stricte (JPEG/PNG/WebP/HEIC uniquement, refus vidéos & > 5 Mo)
      // 2. Compression auto côté client à max 1200px / qualité 0.75 (~1.5 Mo max)
      const processedFile = await compressChatImage(file);
      const previewUrl = URL.createObjectURL(processedFile);
      setPendingPhoto({
        file: processedFile,
        previewUrl,
        caption: '',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur compression photo';
      showToast(msg);
    } finally {
      // Reset file input to allow re-selection
      e.target.value = '';
    }
  };

  const handleSendPhoto = async () => {
    if (isSelfPharma || selfChatBlocked) {
      showToast('Vous ne pouvez pas vous écrire à vous-même.');
      return;
    }
    if (!canClientChat) {
      showToast(
        !isPharmaSubActive
          ? 'Messagerie verrouillée : pharmacie en mode Affichage Simple.'
          : "Cette pharmacie n'est pas de garde actuellement, vous ne pouvez pas lui écrire."
      );
      return;
    }
    if (!pendingPhoto || !pharmacy?.id || !isValidUuid(pharmacy.id)) return;

    let targetConv = conversation;
    if (!targetConv?.id || !isValidUuid(targetConv.id)) {
      try {
        targetConv = await resolveOrCreateConversation(
          clientId,
          pharmacy.id,
          pharmacyOwnerUserId
        );
        setConversation(targetConv);
      } catch (err: any) {
        showToast(err?.message || 'Impossible de créer la conversation.');
        return;
      }
    }

    const receiverUuid =
      targetConv.pharmacy_user_id && isValidUuid(targetConv.pharmacy_user_id)
        ? targetConv.pharmacy_user_id
        : pharmacy.id;

    const photoToSend = pendingPhoto;
    const captionText = photoToSend.caption.trim() || '[image]';
    const optimisticId = makeOptimisticUuid();
    const nowIso = new Date().toISOString();

    // Fermeture instantanée de la preview & affichage optimiste type WhatsApp (0ms)
    setPendingPhoto(null);
    const optimisticMsg: Message = {
      id: optimisticId,
      conversation_id: targetConv.id,
      pharmacy_id: pharmacy.id,
      client_id: clientId,
      sender_id: clientId,
      receiver_id: receiverUuid,
      sender_type: 'client',
      sender: 'client',
      texte: captionText,
      type: 'image',
      media_url: photoToSend.previewUrl,
      delivery_status: 'sending',
      is_read: false,
      created_at: nowIso,
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      const imageUrl = await uploadMediaToSupabase(photoToSend.file, 'images');
      addMessage(targetConv.id, 'client', captionText, {
        idOverride: optimisticId,
        delivery_status: 'sent',
        type: 'image',
        media_url: imageUrl,
        senderId: isValidUuid(clientId) ? clientId : undefined,
        receiverId: receiverUuid,
        pharmacyId: pharmacy.id,
        clientId: isValidUuid(clientId) ? clientId : undefined,
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticId
            ? { ...m, media_url: imageUrl, delivery_status: 'sent' }
            : m
        )
      );
      URL.revokeObjectURL(photoToSend.previewUrl);
    } catch (err: any) {
      console.error('Erreur envoi photo:', err);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticId ? { ...m, delivery_status: 'error' } : m
        )
      );
      URL.revokeObjectURL(photoToSend.previewUrl);
      if (err?.message) showToast(err.message);
    }
  };

  const handleCancelPhoto = () => {
    if (pendingPhoto) {
      URL.revokeObjectURL(pendingPhoto.previewUrl);
      setPendingPhoto(null);
    }
  };

  // Bouton "Map" : ouvre Google Maps avec l'itinéraire automatique Client -> Pharmacie
  const handleOpenGoogleMapsItinerary = () => {
    if (!pharmacy) return;
    const destLat = pharmacy.lat;
    const destLng = pharmacy.lng;

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const latClient = pos.coords.latitude;
          const lngClient = pos.coords.longitude;
          const url = `https://www.google.com/maps/dir/?api=1&origin=${latClient},${lngClient}&destination=${destLat},${destLng}&travelmode=driving`;
          window.open(url, '_blank');
        },
        (err) => {
          console.warn('Geolocation error for itinerary:', err);
          const fallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${destLat},${destLng}&travelmode=driving`;
          window.open(fallbackUrl, '_blank');
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      const fallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${destLat},${destLng}&travelmode=driving`;
      window.open(fallbackUrl, '_blank');
    }
  };

  // Envoi de la position GPS avec gestion d'autorisation
  const handleSendLocation = () => {
    if (!pharmacy) return;
    if (isSelfPharma || selfChatBlocked) {
      showToast('Vous ne pouvez pas vous écrire à vous-même.');
      return;
    }
    if (!canClientChat) {
      showToast("Cette pharmacie n'est pas de garde actuellement, vous ne pouvez pas lui écrire.");
      return;
    }
    if (!navigator.geolocation) {
      showToast('Autorisez micro/galerie/GPS');
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setIsLocating(false);
        const { latitude, longitude } = pos.coords;
        const itineraryUrl = `https://www.google.com/maps/dir/?api=1&origin=${latitude.toFixed(5)},${longitude.toFixed(5)}&destination=${pharmacy.lat},${pharmacy.lng}&travelmode=driving`;
        const text = `📍 Ma position GPS & itinéraire : ${itineraryUrl}`;
        if (pharmacy?.id && isValidUuid(pharmacy.id) && !isSelfPharma && !selfChatBlocked && canClientChat) {
          try {
            let targetConv = conversation;
            if (!targetConv?.id || !isValidUuid(targetConv.id)) {
              targetConv = await resolveOrCreateConversation(
                clientId,
                pharmacy.id,
                pharmacyOwnerUserId
              );
              setConversation(targetConv);
            }
            const receiverUuid =
              targetConv.pharmacy_user_id && isValidUuid(targetConv.pharmacy_user_id)
                ? targetConv.pharmacy_user_id
                : pharmacy.id;
            addMessage(targetConv.id, 'client', text, {
              type: 'text',
              senderId: isValidUuid(clientId) ? clientId : undefined,
              receiverId: receiverUuid,
              pharmacyId: pharmacy.id,
              clientId: isValidUuid(clientId) ? clientId : undefined,
            });
          } catch (err: any) {
            showToast(err?.message || 'Erreur envoi position');
          }
        }
      },
      (err) => {
        setIsLocating(false);
        console.warn('Geolocation error / permission denied:', err);
        showToast('Autorisez micro/galerie/GPS');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
    );
  };

  // Ouverture galerie avec gestion d'autorisation
  const handleOpenGallery = () => {
    try {
      if (fileInputRef.current) {
        fileInputRef.current.click();
      } else {
        showToast('Autorisez micro/galerie/GPS');
      }
    } catch (err) {
      console.warn('Gallery error:', err);
      showToast('Autorisez micro/galerie/GPS');
    }
  };

  // Quick chips for rapid Lomé pharmacy interactions
  const quickChips = [
    'Bonjour, avez-vous ce médicament en stock ?',
    'Quel est le tarif et la posologie ?',
    'Proposez-vous la livraison à Lomé ?',
    'Je serai là dans 15 minutes, êtes-vous ouverts ?',
  ];

  if (!pharmacy && isLoadingPharma) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-[#0b141a] text-slate-300 p-4 gap-3">
        <RefreshCw className="w-6 h-6 animate-spin text-emerald-400" />
        <p className="text-sm font-semibold">Chargement de l&apos;officine...</p>
      </div>
    );
  }

  if (!pharmacy) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-[#0b141a] text-slate-300 p-4">
        <p>Pharmacie introuvable.</p>
        <button
          onClick={onBack}
          className="mt-4 px-4 py-2 rounded-xl bg-[#0A3D8F] hover:bg-[#082e6d] text-white font-bold"
        >
          Retour à la carte
        </button>
      </div>
    );
  }

  if (isSelfPharma || selfChatBlocked) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-[#0b141a] text-slate-200 p-6 text-center">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-sky-500/20 text-sky-300 border border-sky-400/40">
            C&apos;est votre pharmacie
          </span>
          <p className="text-base font-bold text-white">
            Vous ne pouvez pas vous écrire à vous-même.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="w-full px-4 py-2.5 rounded-xl bg-[#0A3D8F] hover:bg-[#082e6d] text-white font-bold cursor-pointer"
          >
            Retour à la carte
          </button>
        </div>
      </div>
    );
  }

  if (!Boolean(pharmacy.is_garde ?? pharmacy.is_online)) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-[#0b141a] text-slate-200 p-6 text-center">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-slate-700/70 text-slate-300 border border-slate-600">
            Fermé • Hors garde
          </span>
          <h3 className="text-lg font-extrabold text-white">{pharmacy.nom}</h3>
          <p className="text-sm sm:text-base font-semibold text-amber-200 leading-relaxed">
            Cette pharmacie n&apos;est pas de garde actuellement, vous ne pouvez pas lui écrire.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="w-full px-4 py-2.5 rounded-xl bg-[#0A3D8F] hover:bg-[#082e6d] text-white font-bold cursor-pointer"
          >
            Retour à la carte
          </button>
        </div>
      </div>
    );
  }

  // Isolation stricte par conversation_id + filtre 24h
  const visibleMessages = messages.filter(
    (m) =>
      !isMessageExpired(m) &&
      (!conversation?.id || m.conversation_id === conversation.id)
  );

  return (
    <div className="h-[100dvh] max-h-[100dvh] w-full flex flex-col bg-[#efeae2] relative overflow-hidden font-sans pt-[60px]">
      {/* 1. EFA GARDE HEADER : fixed top h-[60px] BG BLEU #0A3D8F */}
      <header className="fixed top-0 left-0 right-0 h-[60px] bg-[#0A3D8F] text-white px-2 sm:px-4 flex items-center justify-between z-50 shadow-md">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {/* Back button [←] */}
          <button
            onClick={onBack}
            className="p-1.5 -ml-1 rounded-full hover:bg-white/10 active:bg-white/20 text-white transition-colors cursor-pointer"
            title="Retour à la carte"
          >
            <ArrowLeft className="w-6 h-6" />
          </button>

          {/* Pharmacy Profile Photo / Avatar */}
          <div className="relative shrink-0">
            {pharmacy.photo_url ? (
              <img
                src={pharmacy.photo_url}
                alt={pharmacy.nom}
                className="w-10 h-10 rounded-full object-cover border border-white/30 shadow-sm"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-white text-[#0A3D8F] font-black text-base flex items-center justify-center shadow-sm border border-blue-200">
                ✚
              </div>
            )}
            {/* Presence dot */}
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#0A3D8F] ${
                pharmaOnline ? 'bg-emerald-400 animate-pulse' : 'bg-gray-400'
              }`}
              title={pharmaOnline ? 'En ligne' : 'Hors ligne'}
            />
          </div>

          {/* Nom Pharmacie affiché en tête du Chat côté client */}
          <div className="flex flex-col min-w-0 max-w-[60vw] sm:max-w-none flex-1 justify-center overflow-hidden pr-1">
            <h3 className="text-sm md:text-base font-extrabold text-white truncate max-w-[60vw] sm:max-w-none leading-tight">
              {pharmacy.nom}
            </h3>
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 text-[10px] sm:text-[11px] text-white/90">
              {pharmaOnline ? (
                <span className="text-emerald-300 font-semibold flex items-center gap-1 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  de garde • en ligne
                </span>
              ) : (
                <span className="text-white/75 shrink-0">Messagerie de garde</span>
              )}
              <span className="text-white/40">•</span>
              <span className="truncate max-w-[80px] sm:max-w-[160px] text-white/80">
                {pharmacy.quartier || 'Lomé'}
              </span>
            </div>
          </div>
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Bouton Rafraîchir (gardes + conversations + messages) */}
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="px-2.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 text-white flex items-center gap-1 text-xs font-bold border border-white/20 transition-all cursor-pointer shadow-xs disabled:opacity-60"
            title="Rafraîchir gardes et messages"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="text-[11px] sm:text-xs">Rafraîchir</span>
          </button>

          {/* Bouton "Map" : itinéraire automatique Google Maps client -> pharmacie */}
          <button
            onClick={handleOpenGoogleMapsItinerary}
            className="px-2.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 text-white flex items-center gap-1 text-xs font-bold border border-white/20 transition-all cursor-pointer shadow-xs"
            title="Itinéraire Google Maps vers la pharmacie"
          >
            <MapPin className="w-3.5 h-3.5 text-emerald-300" />
            <span className="text-[11px] sm:text-xs">Map</span>
          </button>

          {/* Info toggle */}
          <button
            onClick={() => setShowInfoBanner(!showInfoBanner)}
            className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 text-white/90 transition-colors cursor-pointer"
            title="Détails officine"
          >
            <Info className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* Call button [📞] : visible uniquement si de garde et pas soi-même */}
          {!isSelfPharma && Boolean(pharmacy?.is_garde ?? pharmacy?.is_online) && (
            <a
              href={`tel:${pharmacy.tel}`}
              onClick={() => recordClientContact(pharmacy.id, 'appel', { clientId, conversationId: conversation?.id })}
              className="p-1.5 sm:px-3 sm:py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center gap-1.5 text-xs font-semibold border border-white/20 transition-all cursor-pointer"
              title="Appeler l'officine"
            >
              <Phone className="w-4 h-4" />
              <span className="hidden sm:inline">Appeler</span>
            </a>
          )}

          {/* Menu Options ... (Bloquer / Signaler) */}
          <div className="relative">
            <button
              onClick={() => setShowOptionsDropdown(!showOptionsDropdown)}
              className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 text-white transition-colors cursor-pointer"
              title="Options de discussion"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {showOptionsDropdown && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowOptionsDropdown(false)}
                />
                <div className="absolute right-0 top-full mt-1.5 w-56 bg-white rounded-2xl shadow-2xl border border-slate-200 py-1.5 z-50 text-slate-800 text-xs font-semibold animate-in fade-in slide-in-from-top-1">
                  {conversation?.is_blocked && conversation.blocked_by_type === 'client' ? (
                    <button
                      onClick={() => {
                        setShowOptionsDropdown(false);
                        handleUnblock();
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 flex items-center gap-2 text-emerald-600 font-bold cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>Débloquer l'officine</span>
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={() => handleOpenBlockModal('block')}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 flex items-center gap-2 text-amber-700 cursor-pointer"
                      >
                        <Ban className="w-4 h-4 text-amber-600" />
                        <span>🚫 Bloquer l'officine</span>
                      </button>
                      <button
                        onClick={() => handleOpenBlockModal('report')}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 flex items-center gap-2 text-red-600 border-t border-slate-100 cursor-pointer"
                      >
                        <ShieldAlert className="w-4 h-4 text-red-600" />
                        <span>⚠️ Signaler et Bloquer</span>
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Toast Notification : "Autorisez micro/galerie/GPS" */}
      {toastMessage && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[100] bg-slate-900/95 text-white border-2 border-amber-400 px-4 py-2.5 rounded-2xl shadow-2xl flex items-center gap-2.5 text-xs sm:text-sm font-black animate-in fade-in slide-in-from-top-3 max-w-sm w-[90%] pointer-events-auto">
          <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="flex-1">{toastMessage}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="p-1 rounded-full text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Info Dropdown Banner */}
      {showInfoBanner && (
        <div className="bg-[#1f2c34] text-white px-4 py-3 text-xs border-b border-gray-700 shadow-lg flex items-center justify-between gap-3 animate-in slide-in-from-top-2 duration-150 z-30">
          <div className="space-y-0.5">
            <p className="font-bold text-emerald-400">{pharmacy.nom}</p>
            <p className="text-gray-300 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              {pharmacy.adresse}
            </p>
            <p className="text-gray-400 text-[11px]">Contact : {pharmacy.tel}</p>
          </div>
          <button
            onClick={() => setShowInfoBanner(false)}
            className="p-1 rounded-full text-gray-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. MESSAGES SCROLL AREA (Responsive 100dvh, scroll auto bottom) */}
      <div
        className="flex-1 overflow-y-auto p-4 pb-24 md:pb-24 space-y-2.5 chat-messages-area scroll-smooth"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 50%, rgba(0,0,0,0.03) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* 24H Auto-Clean Security Notice Banner */}
        <div className="max-w-md mx-auto bg-amber-50/90 border border-amber-200/80 rounded-xl p-2.5 text-center shadow-xs">
          <div className="flex items-center justify-center gap-1.5 text-amber-800 text-[11px] font-bold">
            <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>CONFIDENTIALITÉ MÉDICALE & AUTO-CLEAN 24H</span>
          </div>
          <p className="text-[10px] text-amber-700 mt-0.5 leading-snug">
            Vos messages et ordonnances sont strictement confidentiels et sont automatiquement effacés après 24h.
          </p>
        </div>

        {visibleMessages.length === 0 ? (
          <div className="text-center py-16 text-gray-500 text-xs">
            <div className="w-12 h-12 rounded-full bg-white/80 shadow-sm mx-auto flex items-center justify-center text-[#008069] mb-3 text-lg font-bold">
              💬
            </div>
            <p className="font-semibold text-gray-700">Démarrez votre échange WhatsApp</p>
            <p className="text-gray-500 text-[11px] mt-1 max-w-xs mx-auto">
              Demandez la disponibilité d'un médicament, vos posologies ou transmettez votre ordonnance.
            </p>
          </div>
        ) : (
          visibleMessages.map((m) => {
            const isMe = m.sender === 'client';
            const time = new Date(m.created_at).toLocaleTimeString('fr-FR', {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} animate-in fade-in duration-150`}
              >
                {/* 
                  STYLE WHATSAPP :
                  - Moi (envoyé) : BLEU logo EFA GARDE #0A3D8F avec texte blanc, border-radius 8px 8px 0 8px
                  - Pharmacien (reçu) : bulles blanc #FFFFFF, border-radius 8px 8px 8px 0
                */}
                <div
                  style={{
                    backgroundColor: isMe ? '#0A3D8F' : '#FFFFFF',
                    borderRadius: isMe ? '8px 8px 0px 8px' : '8px 8px 8px 0px',
                  }}
                  className={`max-w-[78%] md:max-w-[65%] px-3.5 py-2 shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] border text-sm md:text-base ${
                    isMe
                      ? 'text-white border-blue-900/30'
                      : 'text-[#111b21] border-black/5'
                  }`}
                >
                  {/* Photo content */}
                  {m.type === 'image' && m.media_url && (
                    <div className="mb-1 rounded-md overflow-hidden bg-black/5 cursor-pointer">
                      <img
                        src={m.media_url}
                        alt="Photo envoyée"
                        onClick={() => setFullViewImageUrl(m.media_url || null)}
                        className="max-h-72 w-full object-cover rounded-md hover:opacity-95 transition-opacity"
                        loading="lazy"
                      />
                    </div>
                  )}

                  {/* Audio voice note content */}
                  {m.type === 'audio' && m.media_url && (
                    <AudioBubblePlayer
                      mediaUrl={m.media_url}
                      duration={m.audio_duration}
                      isMe={isMe}
                    />
                  )}

                  {/* Text message content */}
                  {m.texte && m.texte !== '[image]' && m.texte !== '📷 Photo' && (
                    <p className={`text-sm md:text-base leading-relaxed break-words whitespace-pre-wrap font-normal ${
                      isMe ? 'text-white' : 'text-[#111b21]'
                    }`}>
                      {m.texte}
                    </p>
                  )}

                  {/* Timestamp & read status */}
                  <div className={`flex items-center justify-end gap-1 text-[10px] mt-1 select-none ${
                    isMe ? 'text-blue-200' : 'text-gray-500'
                  }`}>
                    <span>{time}</span>
                    {isMe && (
                      m.delivery_status === 'sending' ? (
                        <Clock className="w-3 h-3 text-blue-200 animate-pulse" />
                      ) : m.delivery_status === 'error' ? (
                        <AlertCircle className="w-3 h-3 text-red-300" />
                      ) : (
                        <CheckCheck className="w-3.5 h-3.5 text-blue-200" />
                      )
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* 3. INPUT BARRE EN BAS FIXED : désactivée si AFFICHAGE_SIMPLE ou !is_garde */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-[#f0f0f0] border-t border-gray-300/80 shadow-md chat-input-bar pb-safe">
        {!canClientChat ? (
          <div className="p-3 max-w-5xl mx-auto w-full flex flex-col sm:flex-row items-center justify-between gap-2 text-slate-700">
            <span className="text-xs sm:text-sm font-semibold text-center sm:text-left">
              {!isPharmaSubActive
                ? "Messagerie et envoi de photos verrouillés : cette pharmacie est en mode Affichage Simple. Vous pouvez l'appeler ou ouvrir l'itinéraire."
                : "Cette pharmacie n'est pas de garde actuellement, vous ne pouvez pas lui écrire."}
            </span>
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2 rounded-xl bg-[#0A3D8F] hover:bg-[#082e6d] text-white text-xs font-bold cursor-pointer shrink-0"
            >
              Retour à la carte
            </button>
          </div>
        ) : conversation?.is_blocked ? (
          <div className="p-3 max-w-5xl mx-auto w-full">
            {conversation.blocked_by_type === 'client' ? (
              <div className="bg-slate-200/90 border border-slate-300 rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-3 text-slate-800 shadow-inner">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                  <Ban className="w-4 h-4 text-slate-600 shrink-0" />
                  <span>🚫 Vous avez bloqué cette conversation</span>
                </div>
                <button
                  type="button"
                  onClick={handleUnblock}
                  className="px-4 py-2 bg-[#0A3D8F] text-white rounded-xl text-xs font-bold hover:bg-[#082e6d] transition-all cursor-pointer shadow-md active:scale-95 shrink-0"
                >
                  Débloquer
                </button>
              </div>
            ) : (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-3 sm:p-4 flex items-center justify-center gap-2 text-red-700 text-xs sm:text-sm font-semibold text-center shadow-xs">
                <Ban className="w-4 h-4 text-red-500 shrink-0" />
                <span>🚫 Vous avez été bloqué par cette officine</span>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Quick Suggestions Chips */}
            <div className="px-3 pt-1.5 pb-1 flex items-center gap-2 overflow-x-auto no-scrollbar max-w-5xl mx-auto w-full">
              {quickChips.map((chip, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSendText(chip)}
                  className="whitespace-nowrap px-3 py-1 rounded-full bg-white hover:bg-gray-50 text-[#111b21] border border-gray-300 text-xs font-medium transition-colors cursor-pointer shrink-0 shadow-2xs"
                >
                  {chip}
                </button>
              ))}
            </div>

            <div className="p-2 pt-0 max-w-5xl mx-auto w-full">
              {/* Microphone Permission Toast Banner */}
              {micPermissionError && (
                <div className="mb-2 p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-2 shadow-sm animate-in fade-in">
                  <div className="flex items-center gap-2">
                    <Mic className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="font-medium">{micPermissionError}</span>
                  </div>
                  <button
                    onClick={() => setMicPermissionError(null)}
                    className="p-1 text-amber-700 hover:text-amber-900 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Hidden File Inputs */}
              <input
                type="file"
                ref={fileInputRef}
                accept="image/jpeg,image/png,image/webp,image/heic"
                onChange={handleFileSelected}
                className="hidden"
              />
              <input
                type="file"
                ref={cameraInputRef}
                accept="image/jpeg,image/png,image/webp,image/heic"
                capture="environment"
                onChange={handleFileSelected}
                className="hidden"
              />

              {/* Live Audio Recording Display */}
              {isRecording ? (
                <div className="flex items-center justify-between gap-3 bg-white px-3 py-2 rounded-full border border-red-200 shadow-inner min-h-[44px]">
                  <div className="flex items-center gap-2.5">
                    <span className="w-3 h-3 rounded-full bg-red-500 animate-ping ml-1" />
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-red-600 flex items-center gap-1">
                        Enregistrement vocal ({recordingSeconds}s)
                      </span>
                      <span className="text-[10px] text-gray-500">
                        Relâchez ou cliquez pour envoyer
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Cancel Button */}
                    <button
                      type="button"
                      onClick={cancelRecording}
                      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full text-gray-500 hover:text-red-500 hover:bg-red-50 transition-colors flex items-center justify-center cursor-pointer"
                      title="Supprimer l'enregistrement"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>

                    {/* Stop & Send Button */}
                    <button
                      type="button"
                      onClick={stopAndSendRecording}
                      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#0A3D8F] hover:bg-[#082e6d] text-white flex items-center justify-center shadow-md active:scale-95 transition-all cursor-pointer"
                      title="Envoyer le message vocal"
                    >
                      <Send className="w-5 h-5 fill-current" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-end gap-1 sm:gap-2">
                  {/* 1. [🎤 micro - navigator.mediaDevices] */}
                  <button
                    type="button"
                    onMouseDown={handleRecordMouseDown}
                    onMouseUp={handleRecordMouseUp}
                    onTouchStart={handleRecordTouchStart}
                    onTouchEnd={handleRecordTouchEnd}
                    onClick={() => {
                      if (!isHoldingRecordRef.current) {
                        if (isRecording) stopAndSendRecording();
                        else startRecording();
                      }
                    }}
                    className="w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] min-h-[40px] rounded-full text-gray-600 hover:text-[#0A3D8F] hover:bg-blue-50 active:bg-blue-100 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    title="Maintenir pour enregistrer un message vocal (Micro)"
                  >
                    <Mic className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2]" />
                  </button>

                  {/* 2. [🖼️ Galerie - input accept="image/*"] */}
                  <button
                    type="button"
                    onClick={handleOpenGallery}
                    className="w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] min-h-[40px] rounded-full text-gray-600 hover:text-[#0A3D8F] hover:bg-blue-50 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    title="Galerie photo"
                  >
                    <ImageIcon className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2]" />
                  </button>

                  {/* 3. [📍 Position GPS - navigator.geolocation] */}
                  <button
                    type="button"
                    disabled={isLocating}
                    onClick={handleSendLocation}
                    className="w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] min-h-[40px] rounded-full text-gray-600 hover:text-[#0A3D8F] hover:bg-blue-50 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                    title="Envoyer ma position GPS"
                  >
                    <MapPin className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2]" />
                  </button>

                  {/* 4. [input text "Message"] : rounded-full, min-h-[44px] */}
                  <div className="flex-1 bg-white rounded-full border border-gray-300 focus-within:border-[#0A3D8F] shadow-xs px-3 sm:px-4 py-1.5 flex items-center transition-colors min-h-[44px]">
                    <textarea
                      ref={textareaRef}
                      value={inputText}
                      onChange={handleTextareaChange}
                      onKeyDown={handleKeyDown}
                      placeholder="Message"
                      rows={1}
                      className="w-full bg-transparent text-[#111b21] text-sm md:text-base resize-none focus:outline-none placeholder:text-gray-500 max-h-28 overflow-y-auto leading-relaxed py-1"
                    />
                  </div>

                  {/* 5. [➤ envoyer] */}
                  <button
                    type="button"
                    disabled={!inputText.trim()}
                    onClick={() => handleSendText()}
                    className="w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] min-h-[40px] rounded-full bg-[#0A3D8F] hover:bg-[#082e6d] disabled:opacity-40 disabled:hover:bg-[#0A3D8F] text-white flex items-center justify-center shrink-0 shadow-md transition-all active:scale-95 cursor-pointer"
                    title="Envoyer"
                  >
                    <Send className="w-5 h-5 fill-current" />
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* 4. PHOTO PREVIEW MODAL (preview avant envoi) */}
      {pendingPhoto && (
        <div className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-sm flex flex-col justify-between p-3 sm:p-6 animate-in fade-in duration-200">
          {/* Top Preview Bar */}
          <div className="flex items-center justify-between text-white">
            <div className="flex items-center gap-2 flex-wrap">
              <ImageIcon className="w-5 h-5 text-emerald-400" />
              <span className="text-sm font-semibold">Aperçu photo</span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                {(pendingPhoto.file.size / 1024).toFixed(0)} Ko • WebP
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Auto-delete 24h
              </span>
            </div>
            <button
              onClick={handleCancelPhoto}
              className="p-2 rounded-full hover:bg-white/20 text-white transition-colors cursor-pointer"
              title="Annuler"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          {/* Centered Image Preview */}
          <div className="flex-1 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
            <img
              src={pendingPhoto.previewUrl}
              alt="Aperçu avant envoi"
              className="max-h-[60vh] max-w-full rounded-2xl object-contain shadow-2xl border border-white/10"
            />
          </div>

          {/* Bottom Bar: Caption + Send */}
          <div className="max-w-xl w-full mx-auto space-y-2">
            <div className="flex items-center gap-2 bg-slate-900/90 border border-slate-700 rounded-2xl px-3 py-1.5 shadow-xl">
              <input
                type="text"
                placeholder="Ajouter une légende (optionnel)..."
                value={pendingPhoto.caption}
                onChange={(e) =>
                  setPendingPhoto({ ...pendingPhoto, caption: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSendPhoto();
                  }
                }}
                className="flex-1 bg-transparent text-white text-sm focus:outline-none placeholder:text-gray-400 py-2"
                autoFocus
              />
              <button
                type="button"
                onClick={handleSendPhoto}
                disabled={isSending}
                className="w-11 h-11 rounded-xl bg-[#0A3D8F] hover:bg-[#082e6d] disabled:opacity-50 text-white flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer shrink-0"
                title="Envoyer la photo"
              >
                <Send className="w-5 h-5" />
              </button>
            </div>
            <p className="text-center text-[11px] text-gray-400">
              La photo sera transmise de manière sécurisée au pharmacien de garde.
            </p>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {fullViewImageUrl && (
        <div
          onClick={() => setFullViewImageUrl(null)}
          className="fixed inset-0 z-[120] bg-black/95 flex items-center justify-center p-4 cursor-zoom-out animate-in fade-in"
        >
          <button
            onClick={() => setFullViewImageUrl(null)}
            className="absolute top-4 right-4 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={fullViewImageUrl}
            alt="Plein écran"
            className="max-h-[90vh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}

      {/* 5. MODALE DE BLOCAGE & SIGNALEMENT */}
      {showBlockModal && (
        <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl text-slate-900 animate-in fade-in zoom-in-95 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center font-bold text-lg ${
                    blockMode === 'report'
                      ? 'bg-red-100 text-red-600'
                      : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {blockMode === 'report' ? (
                    <ShieldAlert className="w-5 h-5" />
                  ) : (
                    <Ban className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    {blockMode === 'report'
                      ? 'Signaler et Bloquer'
                      : 'Bloquer la pharmacie'}
                  </h3>
                  <p className="text-xs text-slate-500">{pharmacy.nom}</p>
                </div>
              </div>
              <button
                onClick={() => setShowBlockModal(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="text-xs font-bold text-slate-700 block">
                Motif du blocage :
              </label>
              <div className="grid grid-cols-2 gap-2">
                {['Spam', 'Harcèlement', 'Injures', 'Autre'].map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => setBlockReason(reason)}
                    className={`p-2.5 rounded-xl border text-xs font-semibold text-left transition-all cursor-pointer ${
                      blockReason === reason
                        ? 'border-red-500 bg-red-50 text-red-700 ring-2 ring-red-400/20'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700'
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>

              {blockMode === 'report' && (
                <div className="space-y-1 pt-1">
                  <label className="text-xs font-bold text-slate-700 block">
                    Détails du signalement (optionnel) :
                  </label>
                  <textarea
                    value={blockDescription}
                    onChange={(e) => setBlockDescription(e.target.value)}
                    placeholder="Précisez le problème rencontré (ex: propos déplacés, refus injustifié...)"
                    rows={3}
                    className="w-full p-2.5 rounded-xl border border-slate-300 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-red-500"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowBlockModal(false)}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleExecuteBlock}
                className={`px-5 py-2.5 rounded-xl text-xs font-extrabold text-white shadow-md active:scale-95 transition-all cursor-pointer ${
                  blockMode === 'report'
                    ? 'bg-red-600 hover:bg-red-700 shadow-red-500/20'
                    : 'bg-amber-600 hover:bg-amber-700 shadow-amber-500/20'
                }`}
              >
                {blockMode === 'report'
                  ? 'Signaler et Bloquer'
                  : 'Confirmer le blocage'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
