import React, { useState, useEffect, useRef } from 'react';
import { Pharmacie, Conversation, Message } from '../types';
import {
  loadConversations,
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
  getSupabaseClient,
  fetchConversations,
  fetchMessages,
  getOrCreateSuperAdminConversation,
  fetchClients,
  getClientDisplayName,
  isSuperAdminId,
  refreshChatAndGardes,
  subscribeChatError,
  isSelfChatAttempt,
  isPharmacyChatSubscriptionActive,
} from '../services/store';
import { compressChatImage } from '../utils/imageCompressor';
import { playNotificationSound } from '../services/sound';
import {
  MessageSquare,
  Send,
  Bell,
  Volume2,
  CheckCheck,
  User,
  Clock,
  Sparkles,
  Phone,
  ShieldCheck,
  Inbox as InboxIcon,
  Mic,
  Camera,
  Paperclip,
  Play,
  Pause,
  X,
  Trash2,
  Image as ImageIcon,
  MoreVertical,
  Ban,
  ShieldAlert,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';

interface PharmaInboxPageProps {
  pharmacies: Pharmacie[];
  activePharmaId: string;
  onSelectActivePharma?: (id: string) => void;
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

export const PharmaInboxPage: React.FC<PharmaInboxPageProps> = ({
  pharmacies,
  activePharmaId,
}) => {
  const currentPharma = activePharmaId
    ? pharmacies.find((p) => p.id === activePharmaId) || null
    : pharmacies[0] || null;
  const isPharmaChatActive = isPharmacyChatSubscriptionActive(currentPharma);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConv, setSelectedConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [fullViewImageUrl, setFullViewImageUrl] = useState<string | null>(null);

  // Toast & Modals
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showOptionsDropdown, setShowOptionsDropdown] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [blockMode, setBlockMode] = useState<'block' | 'report'>('block');
  const [blockReason, setBlockReason] = useState<string>('Spam');
  const [blockDescription, setBlockDescription] = useState<string>('');

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Photo sending
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [pendingPhoto, setPendingPhoto] = useState<{ file: File; previewUrl: string; caption: string } | null>(null);

  // Audio recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micPermissionError, setMicPermissionError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);

  const prevMsgCountRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const selectedConvIdRef = useRef<string | null>(null);
  const soundEnabledRef = useRef<boolean>(soundEnabled);

  useEffect(() => {
    selectedConvIdRef.current = selectedConv?.id || null;
  }, [selectedConv?.id]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  // Auto clean 24h on mount + écouter les erreurs éventuelles d'INSERT chat
  useEffect(() => {
    cleanExpiredMessages();
    return subscribeChatError((errMsg) => {
      showToast(errMsg);
    });
  }, []);

  const isSelfConvForCurrentPharma = (conv: Conversation | null | undefined): boolean => {
    if (!conv || !currentPharma) return false;
    if (conv.admin_id || isSuperAdminId(conv.client_id)) return false;
    const cid = (conv.client_id || '').trim();
    const pid = (conv.pharmacy_id || conv.pharmacie_id || currentPharma.id || '').trim();
    const ownerUid = (
      (currentPharma as any).owner_user_id ||
      (currentPharma as any).user_id ||
      ''
    ).trim();
    if (!cid) return false;
    if (cid === currentPharma.id || (pid && cid === pid) || (ownerUid && cid === ownerUid)) {
      return true;
    }
    return isSelfChatAttempt(cid, currentPharma.id, ownerUid || pid, 'pharma');
  };

  const handleManualRefresh = async () => {
    if (!currentPharma || isRefreshing) return;
    setIsRefreshing(true);
    try {
      const pharmaUserId =
        (currentPharma as any).owner_user_id ||
        (currentPharma as any).user_id ||
        currentPharma.id;
      const res = await refreshChatAndGardes({
        pharmacyId: currentPharma.id,
        pharmacyUserId: pharmaUserId,
        conversationId: selectedConvIdRef.current || undefined,
      });
      const safeConvs = res.conversations.filter((c) => !isSelfConvForCurrentPharma(c));
      setConversations(safeConvs);
      if (selectedConvIdRef.current) {
        setMessages(res.messages);
        prevMsgCountRef.current = res.messages.length;
      } else if (safeConvs.length > 0) {
        setSelectedConv(safeConvs[0]);
        selectedConvIdRef.current = safeConvs[0].id;
        const firstMsgs = await fetchMessages(safeConvs[0].id);
        setMessages(firstMsgs);
        prevMsgCountRef.current = firstMsgs.length;
      }
      showToast('Conversations et gardes actualisées');
    } catch (err) {
      console.error('[EFA CHAT] Erreur rafraîchissement:', err);
      showToast('Erreur lors du rafraîchissement');
    } finally {
      setIsRefreshing(false);
    }
  };

  // Synchronisation pure depuis le cache mémoire (SANS appel Supabase pour éviter toute boucle notifyChange)
  const syncLocalConvs = () => {
    if (!currentPharma) return;
    const pharmaUserId =
      (currentPharma as any).owner_user_id ||
      (currentPharma as any).user_id ||
      currentPharma.id;
    const list = loadConversations(currentPharma.id, undefined, pharmaUserId).filter(
      (c) => !isSelfConvForCurrentPharma(c)
    );
    setConversations(list);

    const activeId = selectedConvIdRef.current;
    if (!activeId && list.length > 0) {
      setSelectedConv(list[0]);
      selectedConvIdRef.current = list[0].id;
    } else if (activeId) {
      const updatedSelected = list.find((c) => c.id === activeId);
      if (updatedSelected) {
        setSelectedConv(updatedSelected);
      } else {
        setSelectedConv(null);
        selectedConvIdRef.current = null;
        setMessages([]);
        prevMsgCountRef.current = 0;
      }
    }
  };

  // Synchronisation depuis Supabase (uniquement au montage, changement de pharmacie, ou polling)
  const refreshFromServer = () => {
    if (!currentPharma) return;
    const pharmaUserId =
      (currentPharma as any).owner_user_id ||
      (currentPharma as any).user_id ||
      currentPharma.id;
    fetchConversations(currentPharma.id, undefined, pharmaUserId)
      .then((serverConvs) => {
        if (serverConvs) {
          const safeServerConvs = serverConvs.filter((c) => !isSelfConvForCurrentPharma(c));
          setConversations(safeServerConvs);
          if (!selectedConvIdRef.current && safeServerConvs.length > 0) {
            setSelectedConv(safeServerConvs[0]);
            selectedConvIdRef.current = safeServerConvs[0].id;
          }
          // Si un client_id n'est pas encore résolu en clients.nom, charger la table clients
          const hasUnresolvedClient = serverConvs.some(
            (c) =>
              c.client_id &&
              !isSuperAdminId(c.client_id) &&
              !c.admin_id &&
              getClientDisplayName(c.client_id) === c.client_id
          );
          if (hasUnresolvedClient) {
            fetchClients().catch(() => {});
          }
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    setSelectedConv(null);
    selectedConvIdRef.current = null;
    setMessages([]);
    prevMsgCountRef.current = 0;
    syncLocalConvs();
    refreshFromServer();
    fetchClients().catch(() => {});
  }, [currentPharma?.id]);

  // Load messages for selected conversation & mark as read
  useEffect(() => {
    if (!selectedConv?.id) {
      setMessages([]);
      return;
    }
    const convId = selectedConv.id;
    markConversationAsRead(convId, 'pharma', currentPharma?.id);
    const msgs = loadMessages(convId);
    setMessages(msgs);
    prevMsgCountRef.current = msgs.length;

    // Synchronisation messages Supabase en temps réel (24h)
    fetchMessages(convId)
      .then((serverMsgs) => {
        if (serverMsgs) {
          setMessages(serverMsgs);
          prevMsgCountRef.current = serverMsgs.length;
        }
      })
      .catch(() => {});
  }, [selectedConv?.id, currentPharma?.id]);

  // Subscribe to realtime store, sound notifications & 5s fallback sync
  useEffect(() => {
    if (!currentPharma) return;

    const unsubscribePresence = trackPresence(
      {
        userId: `pharma-${currentPharma.id}`,
        role: 'pharma',
        pharmacieId: currentPharma.id,
        onlineAt: new Date().toISOString(),
      },
      () => {}
    );

    const unsubscribeStore = subscribeToStore(() => {
      syncLocalConvs();
      const activeConvId = selectedConvIdRef.current;
      if (activeConvId) {
        const msgs = loadMessages(activeConvId);
        if (msgs.length > prevMsgCountRef.current) {
          const lastMsg = msgs[msgs.length - 1];
          if (lastMsg && (lastMsg.sender === 'client' || lastMsg.sender === 'admin')) {
            if (soundEnabledRef.current) {
              playNotificationSound();
            }
            markConversationAsRead(activeConvId, 'pharma', currentPharma.id);
          }
        }
        prevMsgCountRef.current = msgs.length;
        setMessages(msgs);
      }
    });

    const pollInterval = setInterval(() => {
      refreshFromServer();
      fetchClients().catch(() => {});
      const activeConvId = selectedConvIdRef.current;
      if (activeConvId) {
        fetchMessages(activeConvId)
          .then((serverMsgs) => {
            if (serverMsgs) {
              setMessages(serverMsgs);
              prevMsgCountRef.current = serverMsgs.length;
            }
          })
          .catch(() => {});
      }
    }, 12000);

    return () => {
      clearInterval(pollInterval);
      unsubscribePresence();
      unsubscribeStore();
    };
  }, [currentPharma?.id, selectedConv?.id]);

  // Auto-scroll
  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, selectedConv?.id]);

  const handleOpenBlockModal = (mode: 'block' | 'report') => {
    setBlockMode(mode);
    setBlockReason('Spam');
    setBlockDescription('');
    setShowOptionsDropdown(false);
    setShowBlockModal(true);
  };

  const handleExecuteBlock = () => {
    if (!selectedConv || !currentPharma) return;
    const isReport = blockMode === 'report';
    blockConversation(
      selectedConv.id,
      currentPharma.id,
      'pharmacy',
      isReport,
      { reason: blockReason, description: blockDescription.trim() }
    );
    setShowBlockModal(false);
    showToast(isReport ? 'Client signalé et bloqué avec succès' : 'Client bloqué');
    syncLocalConvs();
  };

  const handleUnblock = () => {
    if (!selectedConv) return;
    unblockConversation(selectedConv.id);
    showToast('Conversation débloquée');
    syncLocalConvs();
  };

  const handleSendReply = (quickMsg?: string) => {
    const text = (quickMsg !== undefined ? quickMsg : inputText).trim();
    if (!text || !selectedConv) return;

    if (isSelfConvForCurrentPharma(selectedConv)) {
      showToast('Vous ne pouvez pas vous écrire à vous-même');
      return;
    }

    const isAdminThread =
      isSuperAdminId(selectedConv.client_id) || Boolean(selectedConv.admin_id);
    if (!isPharmaChatActive && !isAdminThread) {
      showToast('Tchat verrouillé : votre pharmacie est en mode AFFICHAGE SIMPLE.');
      return;
    }

    if (selectedConv.is_blocked) {
      if (selectedConv.blocked_by_type === 'client') {
        showToast('Cette conversation a été bloquée par le client.');
      } else {
        showToast('Vous avez bloqué ce patient. Débloquez-le pour répondre.');
      }
      return;
    }

    try {
      addMessage(selectedConv.id, 'pharma', text, {
        type: 'text',
        senderId: currentPharma?.id,
        receiverId: selectedConv.admin_id || selectedConv.client_id,
        pharmacyId: currentPharma?.id,
        clientId: selectedConv.admin_id || selectedConv.client_id,
      });
      setInputText('');
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    } catch (err: any) {
      showToast(err?.message || 'Erreur envoi message');
    }
  };

  const handleOpenSuperAdminChat = () => {
    if (!currentPharma) return;
    const conv = getOrCreateSuperAdminConversation(currentPharma.id);
    syncLocalConvs();
    setSelectedConv(conv);
    selectedConvIdRef.current = conv.id;
    fetchMessages(conv.id).then((serverMsgs) => {
      if (serverMsgs) setMessages(serverMsgs);
    }).catch(() => {});
  };

  // Photo handlers
  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];

    // 1. Refus strict si > 1 Mo
    if (file.size > 1024 * 1024) {
      alert('Fichier supérieur à 1 Mo refusé. Veuillez sélectionner une photo de moins de 1 Mo.');
      e.target.value = '';
      return;
    }

    try {
      // 2. Compression auto côté client à max 500 Ko / 1024px au format WebP
      const processedFile = await compressChatImage(file);
      const previewUrl = URL.createObjectURL(processedFile);
      setPendingPhoto({ file: processedFile, previewUrl, caption: '' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur compression photo';
      alert(msg);
    } finally {
      e.target.value = '';
    }
  };

  const handleSendPhoto = async () => {
    if (!pendingPhoto || !selectedConv || !currentPharma) return;
    if (isSelfConvForCurrentPharma(selectedConv)) {
      showToast('Vous ne pouvez pas vous écrire à vous-même');
      return;
    }
    const isAdminThread =
      isSuperAdminId(selectedConv.client_id) || Boolean(selectedConv.admin_id);
    if (!isPharmaChatActive && !isAdminThread) {
      showToast('Envoi verrouillé : votre pharmacie est en mode AFFICHAGE SIMPLE.');
      return;
    }

    const photoToSend = pendingPhoto;
    const captionText = photoToSend.caption.trim() || '[image]';
    const optimisticId = makeOptimisticUuid();
    const nowIso = new Date().toISOString();

    setPendingPhoto(null);
    const optimisticMsg: Message = {
      id: optimisticId,
      conversation_id: selectedConv.id,
      pharmacy_id: currentPharma.id,
      client_id: selectedConv.admin_id || selectedConv.client_id,
      sender_id: currentPharma.id,
      receiver_id: selectedConv.admin_id || selectedConv.client_id,
      sender_type: 'pharma',
      sender: 'pharma',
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
      const url = await uploadMediaToSupabase(photoToSend.file, 'images');
      addMessage(selectedConv.id, 'pharma', captionText, {
        idOverride: optimisticId,
        delivery_status: 'sent',
        type: 'image',
        media_url: url,
        senderId: currentPharma.id,
        receiverId: selectedConv.admin_id || selectedConv.client_id,
        pharmacyId: currentPharma.id,
        clientId: selectedConv.admin_id || selectedConv.client_id,
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticId
            ? { ...m, media_url: url, delivery_status: 'sent' }
            : m
        )
      );
      URL.revokeObjectURL(photoToSend.previewUrl);
    } catch (err: any) {
      console.error('Erreur envoi photo pharma:', err);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticId ? { ...m, delivery_status: 'error' } : m
        )
      );
      URL.revokeObjectURL(photoToSend.previewUrl);
      if (err?.message) showToast(err.message);
    }
  };

  // Audio voice note handlers
  const startRecording = async () => {
    setMicPermissionError(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMicPermissionError("L'enregistrement audio n'est pas supporté par votre navigateur.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const mediaRecorder = new MediaRecorder(stream);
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
      setMicPermissionError("Autorisez micro/galerie/GPS");
      setTimeout(() => setMicPermissionError(null), 5000);
    }
  };

  const stopAndSendRecording = () => {
    if (!mediaRecorderRef.current || !isRecording) return;
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);

    const duration = recordingSeconds || 1;
    const recorder = mediaRecorderRef.current;

    recorder.onstop = async () => {
      try {
        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        recorder.stream.getTracks().forEach((t) => t.stop());

        if (selectedConv && audioBlob.size > 0) {
          if (isSelfConvForCurrentPharma(selectedConv)) {
            showToast('Vous ne pouvez pas vous écrire à vous-même');
            return;
          }
          const isAdminThread =
            isSuperAdminId(selectedConv.client_id) || Boolean(selectedConv.admin_id);
          if (!isPharmaChatActive && !isAdminThread) {
            showToast('Envoi verrouillé : votre pharmacie est en mode AFFICHAGE SIMPLE.');
            return;
          }
          const audioUrl = await uploadMediaToSupabase(audioBlob, 'audio');
          addMessage(selectedConv.id, 'pharma', '🎤 Message vocal', {
            type: 'audio',
            media_url: audioUrl,
            audio_duration: duration,
            senderId: currentPharma?.id,
            receiverId: selectedConv.admin_id || selectedConv.client_id,
            pharmacyId: currentPharma?.id,
            clientId: selectedConv.admin_id || selectedConv.client_id,
          });
        }
      } catch (err: any) {
        console.error('Erreur enregistrement:', err);
        if (err?.message) showToast(err.message);
      } finally {
        setIsRecording(false);
        setRecordingSeconds(0);
        mediaRecorderRef.current = null;
      }
    };

    recorder.stop();
  };

  const cancelRecording = () => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    if (mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.stream.getTracks().forEach((t) => t.stop());
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    setIsRecording(false);
    setRecordingSeconds(0);
    audioChunksRef.current = [];
    mediaRecorderRef.current = null;
  };

  const pharmaChips = [
    'Bonjour ! Oui, nous avons ce produit en stock.',
    'Veuillez vous munir de votre ordonnance à la pharmacie.',
    'Désolé, ce médicament est actuellement en rupture.',
    'Nous sommes ouverts et de garde toute la nuit jusqu’à 8h.',
  ];

  if (!currentPharma) {
    return <div className="p-8 text-center text-slate-400">Aucune pharmacie active.</div>;
  }

  const threadPharmacy =
    (selectedConv
      ? pharmacies.find(
          (p) => p.id === (selectedConv.pharmacy_id || selectedConv.pharmacie_id)
        )
      : null) || currentPharma;
  const isAdminConvSelected = Boolean(
    selectedConv &&
      (isSuperAdminId(selectedConv.client_id) || selectedConv.admin_id)
  );
  const canReplyInThread = Boolean(
    selectedConv && (isPharmaChatActive || isAdminConvSelected)
  );
  const visibleMessages = messages.filter(
    (m) =>
      !isMessageExpired(m) &&
      (!selectedConv?.id || m.conversation_id === selectedConv.id)
  );

  return (
    <div className="w-full h-full max-w-7xl mx-auto px-2 sm:px-4 py-2 sm:py-3 flex-1 flex flex-col min-h-0 overflow-hidden gap-2 sm:gap-3 relative">
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] bg-slate-900/95 text-white border-2 border-emerald-400 px-4 py-2.5 rounded-2xl shadow-2xl flex items-center gap-2.5 text-xs sm:text-sm font-black animate-in fade-in slide-in-from-top-3 max-w-sm w-[90%] pointer-events-auto">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="flex-1">{toastMessage}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="p-1 rounded-full text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-slate-900 border border-slate-800 p-3 sm:p-4 rounded-2xl shadow-lg shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-600/20 text-emerald-400 flex items-center justify-center font-bold shrink-0">
            <InboxIcon className="w-5 h-5" />
          </div>
          <div className="flex flex-col min-w-0 max-w-[60vw] sm:max-w-none flex-1 overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center sm:gap-1.5 min-w-0 flex-wrap text-sm md:text-base">
              <span className="font-black text-white truncate max-w-[60vw] sm:max-w-none leading-tight">
                Messagerie de garde pharmacie
              </span>
              <span className="hidden sm:inline text-white/50">•</span>
              <span className="font-extrabold text-emerald-400 truncate max-w-[60vw] sm:max-w-none leading-tight">
                {currentPharma.nom}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-400 truncate max-w-[60vw] sm:max-w-none">
              Discussions directes avec les patients de Lomé • Alertes sonores • Auto-clean 24h
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end shrink-0 flex-wrap">
          {/* Bouton Rafraîchir visible (Gardes + Conversations + Messages) */}
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 transition-all cursor-pointer disabled:opacity-60"
            title="Rafraîchir gardes, conversations et messages"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Rafraîchir</span>
          </button>

          {/* Sound Toggle */}
          <button
            onClick={() => {
              playNotificationSound();
              setSoundEnabled(!soundEnabled);
            }}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
              soundEnabled
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
            title="Activer/désactiver l'alerte sonore"
          >
            <Volume2 className="w-4 h-4" />
            <span>{soundEnabled ? 'Son ON' : 'Son OFF'}</span>
          </button>
        </div>
      </div>

      {/* Bannière statut AFFICHAGE_SIMPLE si non activé ACTIVE par Super Admin */}
      {!isPharmaChatActive && (
        <div className="bg-amber-500/15 border border-amber-500/40 text-amber-200 px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Mode AFFICHAGE SIMPLE : la réception de photos et le tchat patients sont verrouillés jusqu&apos;à validation ACTIVE par le Super Admin.
          </span>
        </div>
      )}

      {/* Main Inbox Container (Flex layout 100% height) */}
      <div className="flex-1 min-h-0 h-full w-full bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden flex flex-col md:flex-row">
        {/* Conversations List */}
        <div
          className={`${
            selectedConv ? 'hidden md:flex' : 'flex'
          } w-full md:w-80 lg:w-96 border-r border-slate-800 flex-col bg-slate-900/60 min-h-0 h-full shrink-0 overflow-hidden`}
        >
          <div className="p-3 border-b border-slate-800 bg-slate-800/40 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              Conversations ({conversations.length})
            </span>
            <button
              type="button"
              onClick={handleOpenSuperAdminChat}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[10px] font-black cursor-pointer transition-colors"
              title="Discuter avec le Super Admin"
            >
              👑 Super Admin
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
            {conversations.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs">
                Aucun message reçu pour le moment.
              </div>
            ) : (
              conversations.map((c) => {
                const isSelected = selectedConv?.id === c.id;
                const isAdminConv =
                  isSuperAdminId(c.client_id) || Boolean(c.admin_id);
                const formattedTime = c.updated_at
                  ? new Date(c.updated_at).toLocaleTimeString('fr-FR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '';

                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedConv(c)}
                    className={`p-3 rounded-xl cursor-pointer transition-all border min-h-[48px] flex flex-col justify-center ${
                      isSelected
                        ? 'bg-slate-800 border-emerald-500/60 shadow'
                        : 'bg-slate-800/40 border-slate-800 hover:bg-slate-800/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                          isAdminConv
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-emerald-500/20 text-emerald-400'
                        }`}>
                          {isAdminConv ? '👑' : <User className="w-3.5 h-3.5" />}
                        </div>
                        <span className="text-xs font-bold text-white truncate max-w-[160px]">
                          {isAdminConv
                            ? 'Super Admin EFA'
                            : getClientDisplayName(c.client_id)}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400 shrink-0">{formattedTime}</span>
                    </div>

                    <p className="text-xs text-slate-300 truncate pl-9">
                      {c.last_message || 'Nouvelle conversation'}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Messages Thread */}
        <div
          className={`${
            !selectedConv ? 'hidden md:flex' : 'flex'
          } flex-1 flex-col bg-[#efeae2] text-[#111b21] min-h-0 h-full overflow-hidden`}
        >
          {selectedConv ? (
            <div className="w-full h-full flex flex-col min-h-0 overflow-hidden">
              {/* Thread Header */}
              <div className="p-3 border-b border-gray-300 bg-[#0A3D8F] text-white flex items-center justify-between gap-2 shadow-sm shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    onClick={() => setSelectedConv(null)}
                    className="md:hidden p-1.5 rounded-full hover:bg-white/10 text-white font-bold cursor-pointer"
                    title="Retour aux conversations"
                  >
                    ←
                  </button>
                  <div className="relative shrink-0">
                    <div className="w-9 h-9 rounded-full bg-white/20 text-white flex items-center justify-center font-bold text-sm">
                      <User className="w-5 h-5" />
                    </div>
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0A3D8F] animate-pulse" />
                  </div>
                  <div className="flex flex-col min-w-0 max-w-[60vw] sm:max-w-none justify-center overflow-hidden">
                    <h3 className="text-sm sm:text-base font-extrabold text-white truncate max-w-[60vw] sm:max-w-none">
                      {isSuperAdminId(selectedConv.client_id) || selectedConv.admin_id
                        ? '👑 Super Admin EFA Garde'
                        : getClientDisplayName(selectedConv.client_id)}
                    </h3>
                    <div className="flex flex-col sm:flex-row sm:items-center sm:gap-1 min-w-0 flex-wrap text-xs">
                      <span className="text-[11px] text-blue-100 font-medium truncate max-w-[60vw] sm:max-w-none">
                        Client en direct
                      </span>
                      <span className="hidden sm:inline text-blue-200/60">•</span>
                      <span className="text-[11px] font-bold text-white truncate max-w-[60vw] sm:max-w-none">
                        {threadPharmacy.nom}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden sm:inline text-xs text-white/90 truncate font-semibold">
                    {threadPharmacy.nom}
                  </span>

                  {/* Menu Options ... (Bloquer / Signaler) */}
                  <div className="relative">
                    <button
                      onClick={() => setShowOptionsDropdown(!showOptionsDropdown)}
                      className="p-1.5 rounded-full hover:bg-white/10 text-white transition-colors cursor-pointer"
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
                          {selectedConv?.is_blocked && selectedConv.blocked_by_type === 'pharmacy' ? (
                            <button
                              onClick={() => {
                                setShowOptionsDropdown(false);
                                handleUnblock();
                              }}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 flex items-center gap-2 text-emerald-600 font-bold cursor-pointer"
                            >
                              <ShieldCheck className="w-4 h-4 text-emerald-600" />
                              <span>Débloquer ce patient</span>
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => handleOpenBlockModal('block')}
                                className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 flex items-center gap-2 text-amber-700 cursor-pointer"
                              >
                                <Ban className="w-4 h-4 text-amber-600" />
                                <span>🚫 Bloquer ce patient</span>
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
              </div>

              {/* Messages Content (Style WhatsApp) - Scrollable avec height calc et flex column */}
              <div
                style={{
                  height: 'calc(100vh - 230px)',
                  overflowY: 'auto',
                  flex: '1 1 0%',
                  display: 'flex',
                  flexDirection: 'column',
                  backgroundImage:
                    'radial-gradient(circle at 50% 50%, rgba(0,0,0,0.03) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
                className="w-full flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-2.5 !overflow-y-auto"
              >
                {visibleMessages.length === 0 ? (
                  <div className="text-center py-12 text-gray-500 text-xs">
                    Aucun message dans ce fil.
                  </div>
                ) : (
                  visibleMessages.map((m) => {
                    const isMe = m.sender === 'pharma';
                    const time = new Date(m.created_at).toLocaleTimeString('fr-FR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} animate-in fade-in duration-150`}
                      >
                        <div
                          style={{
                            backgroundColor: isMe ? '#0A3D8F' : '#FFFFFF',
                            borderRadius: isMe ? '8px 8px 0px 8px' : '8px 8px 8px 0px',
                          }}
                          className={`max-w-[85%] px-3.5 py-2 shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] border ${
                            isMe ? 'text-white border-blue-900/30' : 'text-[#111b21] border-black/5'
                          }`}
                        >
                          {!canReplyInThread && !isMe ? (
                            <p className="text-xs italic text-amber-800 flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>Message / photo verrouillé (validation Super Admin requise)</span>
                            </p>
                          ) : (
                            <>
                              {/* Photo content */}
                              {m.type === 'image' && m.media_url && (
                                <div className="mb-1 rounded-md overflow-hidden bg-black/5 cursor-pointer">
                                  <img
                                    src={m.media_url}
                                    alt="Photo"
                                    onClick={() => setFullViewImageUrl(m.media_url || null)}
                                    className="max-h-64 w-full object-cover rounded-md hover:opacity-95"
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

                              {m.texte && m.texte !== '[image]' && m.texte !== '📷 Photo' && (
                                <p className={`text-[14px] leading-relaxed break-words whitespace-pre-wrap ${
                                  isMe ? 'text-white' : 'text-[#111b21]'
                                }`}>
                                  {m.texte}
                                </p>
                              )}
                            </>
                          )}

                          <div className={`flex items-center justify-end gap-1 text-[10px] mt-1 select-none ${
                            isMe ? 'text-blue-200' : 'text-gray-500'
                          }`}>
                            <span>{time}</span>
                            {isMe &&
                              (m.delivery_status === 'sending' ? (
                                <Clock className="w-3.5 h-3.5 text-blue-200 animate-pulse" />
                              ) : m.delivery_status === 'error' ? (
                                <AlertCircle className="w-3.5 h-3.5 text-red-300" />
                              ) : (
                                <CheckCheck className="w-3.5 h-3.5 text-blue-200" />
                              ))}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} className="h-2 shrink-0" />
              </div>

              {/* Quick Reply Presets or Blocked Banner */}
              {!canReplyInThread ? (
                <div className="p-3 sm:p-4 bg-amber-50 border-t border-amber-200">
                  <div className="bg-amber-100/80 border border-amber-300 rounded-2xl p-3 sm:p-4 flex items-center justify-center gap-2 text-amber-900 text-xs sm:text-sm font-semibold text-center">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      Messagerie et réception photos verrouillées (statut AFFICHAGE SIMPLE — validation Super Admin requise).
                    </span>
                  </div>
                </div>
              ) : selectedConv?.is_blocked ? (
                <div className="p-3 sm:p-4 bg-slate-100 border-t border-gray-300">
                  {selectedConv.blocked_by_type === 'pharmacy' ? (
                    <div className="bg-slate-200 border border-slate-300 rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-3 text-slate-800 shadow-inner">
                      <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                        <Ban className="w-4 h-4 text-slate-600 shrink-0" />
                        <span>🚫 Vous avez bloqué ce patient</span>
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
                      <span>🚫 Ce patient a bloqué cette conversation</span>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="px-3 py-1.5 bg-[#f0f2f5] border-t border-gray-300 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                    {pharmaChips.map((chip, idx) => (
                      <button
                        key={idx}
                        onClick={() => handleSendReply(chip)}
                        className="whitespace-nowrap px-3 py-1 rounded-full bg-white hover:bg-gray-100 text-[#111b21] border border-gray-300 text-[11px] font-medium transition-colors cursor-pointer shrink-0 shadow-2xs"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>

                  {/* Send Input Bar */}
                  <div className="p-2 sm:p-3 bg-[#f0f2f5] border-t border-gray-300">
                    {micPermissionError && (
                      <div className="mb-2 p-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-2 shadow-xs">
                        <span>{micPermissionError}</span>
                        <button onClick={() => setMicPermissionError(null)} className="p-0.5 text-amber-700">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <input
                      type="file"
                      ref={fileInputRef}
                      accept="image/*"
                      onChange={handleFileSelected}
                      className="hidden"
                    />
                    <input
                      type="file"
                      ref={cameraInputRef}
                      accept="image/*"
                      capture="environment"
                      onChange={handleFileSelected}
                      className="hidden"
                    />

                    {isRecording ? (
                      <div className="flex items-center justify-between gap-3 bg-white px-3 py-2 rounded-xl border border-red-200">
                        <span className="text-xs font-bold text-red-600 flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
                          Enregistrement vocal ({recordingSeconds}s)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={cancelRecording}
                            className="p-1.5 text-gray-500 hover:text-red-500"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={stopAndSendRecording}
                            className="px-3 py-1.5 rounded-lg bg-[#0A3D8F] hover:bg-[#082f6e] text-white text-xs font-bold flex items-center gap-1"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Envoyer
                          </button>
                        </div>
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSendReply();
                        }}
                        className="flex items-center gap-1.5 sm:gap-2"
                      >
                        <button
                          type="button"
                          onClick={startRecording}
                          className="w-10 h-10 rounded-full text-gray-600 hover:text-[#0A3D8F] hover:bg-gray-200 flex items-center justify-center shrink-0"
                          title="Enregistrer message vocal"
                        >
                          <Mic className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="w-10 h-10 rounded-full text-gray-600 hover:text-[#0A3D8F] hover:bg-gray-200 flex items-center justify-center shrink-0"
                          title="Joindre image"
                        >
                          <Paperclip className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="w-10 h-10 rounded-full text-gray-600 hover:text-[#0A3D8F] hover:bg-gray-200 flex items-center justify-center shrink-0"
                          title="Prendre photo"
                        >
                          <Camera className="w-5 h-5" />
                        </button>

                        <input
                          type="text"
                          placeholder="Répondre au patient..."
                          value={inputText}
                          onChange={(e) => setInputText(e.target.value)}
                          className="flex-1 h-11 bg-white text-sm text-[#111b21] px-3.5 rounded-xl border border-gray-300 focus:outline-none focus:border-[#0A3D8F] placeholder:text-gray-500 shadow-2xs"
                        />
                        <button
                          type="submit"
                          disabled={!inputText.trim()}
                          className="h-11 w-11 rounded-xl bg-[#0A3D8F] hover:bg-[#082f6e] disabled:opacity-40 text-white font-bold transition-all shadow-md flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
                          title="Envoyer"
                        >
                          <Send className="w-5 h-5" />
                        </button>
                      </form>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-gray-500">
              <MessageSquare className="w-12 h-12 text-gray-400 mb-3" />
              <p className="text-sm font-semibold text-gray-700">
                Sélectionnez une conversation à gauche
              </p>
              <p className="text-xs text-gray-500 mt-1">
                Les questions posées par les clients s’afficheront ici en direct.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Photo Preview Modal */}
      {pendingPhoto && (
        <div className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-sm flex flex-col justify-between p-4">
          <div className="flex items-center justify-between text-white">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold">Aperçu photo</span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                {(pendingPhoto.file.size / 1024).toFixed(0)} Ko • WebP
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Auto-delete 24h
              </span>
            </div>
            <button
              onClick={() => {
                URL.revokeObjectURL(pendingPhoto.previewUrl);
                setPendingPhoto(null);
              }}
              className="p-2 text-white hover:bg-white/10 rounded-full transition-colors cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
          <div className="flex-1 flex items-center justify-center p-4">
            <img
              src={pendingPhoto.previewUrl}
              alt="Aperçu"
              className="max-h-[60vh] max-w-full rounded-xl object-contain"
            />
          </div>
          <div className="max-w-md w-full mx-auto flex items-center gap-2 bg-slate-900 p-2 rounded-xl border border-slate-700">
            <input
              type="text"
              placeholder="Légende..."
              value={pendingPhoto.caption}
              onChange={(e) => setPendingPhoto({ ...pendingPhoto, caption: e.target.value })}
              className="flex-1 bg-transparent text-white text-xs px-2 focus:outline-none"
            />
            <button
              onClick={handleSendPhoto}
              className="px-4 py-2 bg-[#0A3D8F] hover:bg-[#082f6e] text-white rounded-lg text-xs font-bold"
            >
              Envoyer
            </button>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {fullViewImageUrl && (
        <div
          onClick={() => setFullViewImageUrl(null)}
          className="fixed inset-0 z-[120] bg-black/95 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            onClick={() => setFullViewImageUrl(null)}
            className="absolute top-4 right-4 p-3 rounded-full bg-white/10 text-white"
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

      {/* MODALE DE BLOCAGE & SIGNALEMENT */}
      {showBlockModal && selectedConv && (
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
                      ? 'Signaler et Bloquer le patient'
                      : 'Bloquer le patient'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {getClientDisplayName(selectedConv.client_id)}
                  </p>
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
                    placeholder="Précisez le motif (harcèlement répété, demandes illicites, insultes...)"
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
