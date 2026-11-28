'use client';

import { useEffect, useRef, useState, useCallback, use } from 'react';
import { useSearchParams } from 'next/navigation';
import { getSocket } from '@/lib/socket';
import {
  Member, ChatMessage, RoomState,
  extractYouTubeId, detectVideoType, formatTime
} from '@/lib/types';
import { useWebRTC } from '@/lib/useWebRTC';
import YouTubePlayer, { YTPlayer } from '@/components/YouTubePlayer';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play, Pause, Volume2, VolumeX, Mic, MicOff,
  MessageCircle, Users, Settings, Copy, Check,
  Maximize, Minimize, ChevronRight, MonitorUp, MonitorOff,
  Upload, Link as LinkIcon, Send, X, Info, Film, Headphones,
  RotateCcw, RotateCw, Scaling
} from 'lucide-react';

function RemoteAudioPlayer({
  stream,
  muted,
  volume,
}: {
  stream: MediaStream;
  muted: boolean;
  volume: number;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.srcObject = stream;
      audioRef.current.play().catch(() => {});
    }
  }, [stream]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
      audioRef.current.volume = volume;
    }
  }, [muted, volume]);

  return <audio ref={audioRef} autoPlay playsInline />;
}

export default function RoomPageInner({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId: rawRoomId } = use(params);
  const roomId = rawRoomId.trim().toUpperCase();
  const searchParams = useSearchParams();
  const username = searchParams.get('username') || 'Guest';
  const mode = searchParams.get('mode') || 'join';

  // ─── Room State ──────────────────────────────────────────────────────────
  const [connected, setConnected] = useState(false);
  const [inRoom, setInRoom] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [roomState, setRoomState] = useState<RoomState>({
    videoUrl: '',
    videoType: 'url',
    localFileName: '',
    isPlaying: false,
    currentTime: 0,
    playbackRate: 1,
  });
  const [error, setError] = useState('');

  // ─── Video State ─────────────────────────────────────────────────────────
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [localFile, setLocalFile] = useState<string | null>(null);
  const [localFilePrompt, setLocalFilePrompt] = useState('');
  const [videoFitMode, setVideoFitMode] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [screenPaused, setScreenPaused] = useState(false);

  // ─── Dual Audio State ────────────────────────────────────────────────────
  // 'video-only': only video inbuilt sound; 'both': video sound + room/mic sound
  const [audioMode, setAudioMode] = useState<'video-only' | 'both'>('both');
  const [roomVolume, setRoomVolume] = useState(1);

  // ─── UI State ────────────────────────────────────────────────────────────
  const [showChat, setShowChat] = useState(true);
  const [showMembers, setShowMembers] = useState(false);
  const [showVideoSource, setShowVideoSource] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [videoInput, setVideoInput] = useState('');
  const [copiedRoomId, setCopiedRoomId] = useState(false);
  const [notification, setNotification] = useState('');
  const [isMobile, setIsMobile] = useState(false);

  // ─── Refs ────────────────────────────────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement>(null);
  const ytPlayerRef = useRef<YTPlayer | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const isUpdatingRef = useRef(false);
  const showChatRef = useRef(showChat);
  showChatRef.current = showChat;
  const socket = getSocket();

  // ─── WebRTC (Room Audio + VLC/Screen Share) ──────────────────────────────
  const {
    micActive,
    toggleMic: webrtcToggleMic,
    screenSharing,
    startScreenShare,
    startCustomStream,
    stopScreenShare,
    localScreenStream,
    remoteScreenStream,
    remoteAudioStreams,
  } = useWebRTC({ socket, roomId, members, inRoom });
  const [broadcastingLocal, setBroadcastingLocal] = useState(false);

  const showNotif = useCallback((msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(''), 3000);
  }, []);

  // Detect mobile & default chat collapsed on small screens
  useEffect(() => {
    const check = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
    };
    check();
    if (window.innerWidth < 768) {
      setShowChat(false);
    }
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Attach screen stream to screenVideoRef
  useEffect(() => {
    const stream = localScreenStream || remoteScreenStream;
    if (screenVideoRef.current && stream) {
      screenVideoRef.current.srcObject = stream;
      screenVideoRef.current.play().catch(() => {});
    }
  }, [localScreenStream, remoteScreenStream]);

  // ─── Socket Setup ────────────────────────────────────────────────────────
  useEffect(() => {
    const joinOrCreate = () => {
      if (mode === 'create') {
        socket.emit('create-room', { roomId, username });
      } else {
        socket.emit('join-room', { roomId, username });
      }
    };

    const onConnect = () => {
      setConnected(true);
      joinOrCreate();
    };
    const onDisconnect = () => setConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    if (socket.connected) {
      setConnected(true);
      joinOrCreate();
    }

    socket.on('room-joined', ({ isHost: h, members: m, state, messages: msgs }: {
      isHost: boolean; members: Member[]; state: RoomState; messages: ChatMessage[];
    }) => {
      setInRoom(true);
      setIsHost(h);
      setMembers(m);
      setMessages(msgs || []);
      setRoomState(state);
      if (state.videoType === 'local' && state.localFileName) {
        setLocalFilePrompt(state.localFileName);
      }
      if (state.videoUrl && state.videoType !== 'local' && state.videoType !== 'screen') {
        setTimeout(() => {
          if (videoRef.current && state.videoType !== 'youtube') {
            videoRef.current.currentTime = state.currentTime;
            if (state.isPlaying) videoRef.current.play().catch(() => {});
          }
          setIsPlaying(state.isPlaying);
        }, 500);
      }
      showNotif(`Joined room ${roomId} 🎉`);
    });

    socket.on('error', ({ message }: { message: string }) => setError(message));

    socket.on('member-joined', ({ members: m, username: u }: { members: Member[]; username: string }) => {
      setMembers(m);
      showNotif(`${u} joined 👋`);
    });

    socket.on('member-left', ({ members: m, username: u }: { members: Member[]; username: string }) => {
      setMembers(m);
      showNotif(`${u} left`);
    });

    socket.on('members-updated', ({ members: m }: { members: Member[] }) => {
      setMembers(m);
    });

    socket.on('host-changed', () => {
      setIsHost(true);
      showNotif('You are now the host 👑');
    });

    socket.on('sync-play', ({ currentTime: ct }: { currentTime: number }) => {
      isUpdatingRef.current = true;
      if (videoRef.current) {
        if (Math.abs(videoRef.current.currentTime - ct) > 1.5) videoRef.current.currentTime = ct;
        videoRef.current.play().catch(() => {});
      }
      if (screenVideoRef.current) {
        screenVideoRef.current.play().catch(() => {});
        setScreenPaused(false);
      }
      if (ytPlayerRef.current) {
        try {
          if (Math.abs(ytPlayerRef.current.getCurrentTime() - ct) > 1.5) {
            ytPlayerRef.current.seekTo(ct, true);
          }
          ytPlayerRef.current.playVideo();
        } catch {}
      }
      setIsPlaying(true);
      setTimeout(() => { isUpdatingRef.current = false; }, 500);
    });

    socket.on('sync-pause', ({ currentTime: ct }: { currentTime: number }) => {
      isUpdatingRef.current = true;
      if (videoRef.current) {
        videoRef.current.pause();
        if (Math.abs(videoRef.current.currentTime - ct) > 0.5) videoRef.current.currentTime = ct;
      }
      if (screenVideoRef.current) {
        screenVideoRef.current.pause();
        setScreenPaused(true);
      }
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
          if (Math.abs(ytPlayerRef.current.getCurrentTime() - ct) > 0.8) {
            ytPlayerRef.current.seekTo(ct, true);
          }
        } catch {}
      }
      setIsPlaying(false);
      setTimeout(() => { isUpdatingRef.current = false; }, 500);
    });

    socket.on('sync-seek', ({ currentTime: ct }: { currentTime: number }) => {
      isUpdatingRef.current = true;
      if (videoRef.current) videoRef.current.currentTime = ct;
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.seekTo(ct, true);
        } catch {}
      }
      setTimeout(() => { isUpdatingRef.current = false; }, 500);
    });

    socket.on('sync-video-change', ({ videoUrl, videoType, localFileName }: {
      videoUrl: string; videoType: RoomState['videoType']; localFileName?: string;
    }) => {
      setRoomState(prev => ({
        ...prev,
        videoUrl,
        videoType,
        localFileName: localFileName || '',
        isPlaying: false,
        currentTime: 0,
      }));
      if (videoType === 'local' && localFileName) {
        setLocalFile(null);
        setLocalFilePrompt(localFileName);
        showNotif(`Friend loaded: ${localFileName} — select the same file to sync!`);
      } else {
        setLocalFile(null);
        setLocalFilePrompt('');
        showNotif(videoType === 'screen' ? 'Screen/VLC share started 🖥️' : 'Video changed! 🎬');
      }
      setIsPlaying(false);
    });

    socket.on('screen-share-stopped', () => {
      setRoomState(prev => (prev.videoType === 'screen' ? { ...prev, videoType: 'url', videoUrl: '' } : prev));
      showNotif('Screen share ended');
    });

    socket.on('chat-message', (msg: ChatMessage) => {
      setMessages(prev => [...prev, msg]);
      if (!showChatRef.current) {
        setUnreadCount(c => c + 1);
      }
    });

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room-joined');
      socket.off('error');
      socket.off('member-joined');
      socket.off('member-left');
      socket.off('members-updated');
      socket.off('host-changed');
      socket.off('sync-play');
      socket.off('sync-pause');
      socket.off('sync-seek');
      socket.off('sync-video-change');
      socket.off('screen-share-stopped');
      socket.off('chat-message');
    };
  }, [roomId, username, mode, socket, showNotif]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const resetControlsTimer = useCallback(() => {
    setShowControls(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 3000);
  }, [isPlaying]);

  useEffect(() => {
    if (!isPlaying) setShowControls(true);
  }, [isPlaying]);

  // ─── Video Events ────────────────────────────────────────────────────────
  const handlePlay = useCallback(() => {
    if (isUpdatingRef.current) return;
    const ct = videoRef.current?.currentTime || 0;
    setIsPlaying(true);
    socket.emit('video-play', { roomId, currentTime: ct });
  }, [roomId, socket]);

  const handlePause = useCallback(() => {
    if (isUpdatingRef.current) return;
    const ct = videoRef.current?.currentTime || 0;
    setIsPlaying(false);
    socket.emit('video-pause', { roomId, currentTime: ct });
  }, [roomId, socket]);

  const handleSeeked = useCallback(() => {
    if (isUpdatingRef.current) return;
    const ct = videoRef.current?.currentTime || 0;
    socket.emit('video-seek', { roomId, currentTime: ct });
  }, [roomId, socket]);

  const lastTimeUiUpdateRef = useRef(0);
  const handleTimeUpdate = useCallback(() => {
    const now = performance.now();
    if (now - lastTimeUiUpdateRef.current < 450) return;
    lastTimeUiUpdateRef.current = now;
    setCurrentTime(videoRef.current?.currentTime || 0);
  }, []);

  const handleLoadedMetadata = useCallback(() => {
    setDuration(videoRef.current?.duration || 0);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }, []);

  const handleSeekBarChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
      setCurrentTime(val);
      socket.emit('video-seek', { roomId, currentTime: val });
    }
  }, [roomId, socket]);

  const handleVolumeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (videoRef.current) videoRef.current.volume = val;
    if (screenVideoRef.current && !localScreenStream) screenVideoRef.current.volume = val;
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.setVolume(val * 100);
        if (val > 0) ytPlayerRef.current.unMute();
      } catch {}
    }
    setMuted(val === 0);
  }, [localScreenStream]);

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    if (videoRef.current) videoRef.current.muted = nextMuted;
    if (screenVideoRef.current && !localScreenStream) screenVideoRef.current.muted = nextMuted;
    if (ytPlayerRef.current) {
      try {
        if (nextMuted) ytPlayerRef.current.mute();
        else ytPlayerRef.current.unMute();
      } catch {}
    }
    setMuted(nextMuted);
  }, [muted, localScreenStream]);

  const skipTime = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    const nextTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
    socket.emit('video-seek', { roomId, currentTime: nextTime });
  }, [roomId, socket]);

  const cycleVideoFit = useCallback(() => {
    setVideoFitMode(prev => {
      const next = prev === 'contain' ? 'cover' : prev === 'cover' ? 'fill' : 'contain';
      const label = next === 'contain' ? 'Fit (Original)' : next === 'cover' ? 'Zoom (Fill Screen)' : 'Stretch';
      showNotif(`Video Size: ${label}`);
      return next;
    });
  }, [showNotif]);

  const toggleScreenPlay = useCallback(() => {
    const v = screenVideoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setScreenPaused(false);
      socket.emit('video-play', { roomId, currentTime: 0 });
    } else {
      v.pause();
      setScreenPaused(true);
      socket.emit('video-pause', { roomId, currentTime: 0 });
    }
  }, [roomId, socket]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // ─── Mic & Dual Audio ────────────────────────────────────────────────────
  const handleToggleMic = async () => {
    try {
      const nowOn = await webrtcToggleMic();
      showNotif(nowOn ? 'Room Mic ON 🎤' : 'Room Mic OFF 🔇');
    } catch {
      showNotif('Microphone permission denied ❌');
    }
  };

  const toggleAudioMode = () => {
    const newMode = audioMode === 'video-only' ? 'both' : 'video-only';
    setAudioMode(newMode);
    socket.emit('audio-mode-change', { roomId, audioMode: newMode });
    showNotif(
      newMode === 'both'
        ? '🔊 Audio: Video + Room Sound'
        : '🎬 Audio: Video Sound Only (Room muted)'
    );
  };

  // ─── Video Sources ───────────────────────────────────────────────────────
  const handleVideoSubmit = () => {
    const url = videoInput.trim();
    if (!url) return;
    setBroadcastingLocal(false);
    if (screenSharing) stopScreenShare();
    const type = detectVideoType(url);
    socket.emit('video-change', { roomId, videoUrl: url, videoType: type });
    setRoomState(prev => ({
      ...prev,
      videoUrl: url,
      videoType: type,
      localFileName: '',
      isPlaying: false,
      currentTime: 0,
    }));
    setLocalFile(null);
    setLocalFilePrompt('');
    setVideoInput('');
    setShowVideoSource(false);
    showNotif('Video loaded! ▶️');
  };

  const handleLocalFile = (e: React.ChangeEvent<HTMLInputElement>, broadcast = false) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (screenSharing) stopScreenShare();
    const url = URL.createObjectURL(file);
    setLocalFile(url);
    setLocalFilePrompt('');
    setBroadcastingLocal(broadcast);
    setRoomState(prev => ({
      ...prev,
      videoUrl: '',
      videoType: broadcast ? 'screen' : 'local',
      localFileName: file.name,
      isPlaying: false,
      currentTime: 0,
    }));
    socket.emit('video-change', {
      roomId,
      videoUrl: '',
      videoType: broadcast ? 'screen' : 'local',
      localFileName: file.name,
    });
    setShowVideoSource(false);
    showNotif(broadcast ? `Streaming ${file.name} live to everyone! 🎬` : `Loaded: ${file.name} 📂`);
  };

  const handleLocalCanPlay = useCallback(() => {
    setBuffering(false);
    if (!broadcastingLocal || !videoRef.current) return;
    const el = videoRef.current as HTMLVideoElement & {
      captureStream?: (fps?: number) => MediaStream;
      mozCaptureStream?: (fps?: number) => MediaStream;
    };
    try {
      const stream = el.captureStream ? el.captureStream(60) : el.mozCaptureStream?.(60);
      if (stream && !screenSharing) {
        startCustomStream(stream);
      }
    } catch {
      showNotif('Live stream not supported in this browser for local files');
    }
  }, [broadcastingLocal, screenSharing, startCustomStream, showNotif]);

  const handleStartScreenShare = async () => {
    try {
      setBroadcastingLocal(false);
      await startScreenShare();
      setLocalFile(null);
      setLocalFilePrompt('');
      setRoomState(prev => ({ ...prev, videoType: 'screen', videoUrl: 'screen-share' }));
      setShowVideoSource(false);
      showNotif('Sharing VLC / Screen in Full HD 🖥️');
    } catch {
      showNotif('Screen share cancelled');
    }
  };

  // ─── YouTube Sync Handlers ───────────────────────────────────────────────
  const handleYTReady = useCallback((player: YTPlayer) => {
    ytPlayerRef.current = player;
    if (roomState.currentTime > 1) {
      isUpdatingRef.current = true;
      player.seekTo(roomState.currentTime, true);
      if (roomState.isPlaying) player.playVideo();
      setTimeout(() => { isUpdatingRef.current = false; }, 600);
    }
  }, [roomState.currentTime, roomState.isPlaying]);

  const handleYTPlay = useCallback((ct: number) => {
    setIsPlaying(true);
    socket.emit('video-play', { roomId, currentTime: ct });
  }, [roomId, socket]);

  const handleYTPause = useCallback((ct: number) => {
    setIsPlaying(false);
    socket.emit('video-pause', { roomId, currentTime: ct });
  }, [roomId, socket]);

  const handleYTSeek = useCallback((ct: number) => {
    socket.emit('video-seek', { roomId, currentTime: ct });
  }, [roomId, socket]);

  // ─── Chat ────────────────────────────────────────────────────────────────
  const sendMessage = () => {
    if (!chatInput.trim()) return;
    socket.emit('chat-message', { roomId, message: chatInput.trim(), username, timestamp: Date.now() });
    setChatInput('');
  };

  const copyRoomId = () => {
    navigator.clipboard.writeText(roomId);
    setCopiedRoomId(true);
    setTimeout(() => setCopiedRoomId(false), 2000);
  };

  const videoSrc = localFile || (roomState.videoType === 'url' ? roomState.videoUrl : '');
  const youtubeId = roomState.videoType === 'youtube' ? extractYouTubeId(roomState.videoUrl) : null;
  const isScreenActive = Boolean((localScreenStream && !broadcastingLocal) || remoteScreenStream);

  // ─── Error / Loading States ──────────────────────────────────────────────
  if (error) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center p-4">
        <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-8 text-center max-w-md">
          <div className="text-5xl mb-4">❌</div>
          <h2 className="text-xl font-bold text-red-400 mb-2">Room Not Found</h2>
          <p className="text-gray-400 mb-6">{error}</p>
          <a href="/" className="inline-block bg-purple-600 hover:bg-purple-500 text-white px-6 py-3 rounded-xl font-medium transition-colors">
            ← Back to Home
          </a>
        </div>
      </div>
    );
  }

  if (!inRoom) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 border-4 border-purple-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-gray-400 animate-pulse">
            Connecting to room <span className="font-mono font-bold text-purple-300">{roomId}</span>...
          </p>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <>
      {showChat && !showMembers && (
        <>
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {messages.length === 0 && (
              <div className="text-center text-gray-600 text-sm py-8 select-none">
                <div className="text-3xl mb-2">💬</div>
                No messages yet. Say hi!
              </div>
            )}
            {messages.map(msg => (
              <div key={msg.id} className={`flex flex-col chat-message-enter ${msg.username === username ? 'items-end' : 'items-start'}`}>
                <span className="text-xs text-gray-500 mb-0.5 px-1">{msg.username}</span>
                <div className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm break-words leading-relaxed ${
                  msg.username === username
                    ? 'bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-br-sm'
                    : 'bg-gray-800 text-gray-200 rounded-bl-sm'
                }`}>
                  {msg.message}
                </div>
                <span className="text-xs text-gray-700 mt-0.5 px-1">
                  {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
          <div className="p-3 border-t border-white/10 flex-shrink-0">
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Type a message..."
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
                className="flex-1 bg-gray-800 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-purple-500 transition-colors"
                maxLength={500}
              />
              <button
                onClick={sendMessage}
                disabled={!chatInput.trim()}
                className="bg-purple-600 hover:bg-purple-500 disabled:opacity-30 text-white p-2.5 rounded-xl transition-colors flex-shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        </>
      )}

      {showMembers && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <div className="bg-gray-800/80 rounded-xl p-3 mb-4 border border-white/5">
            <div className="text-xs text-gray-500 mb-1">Room ID – Share to invite</div>
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold text-purple-300 tracking-widest text-xl">{roomId}</span>
              <button onClick={copyRoomId} className="text-gray-400 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors">
                {copiedRoomId ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
            <div className="text-xs text-gray-600 mt-1">Share this code with your friends 🔗</div>
          </div>

          {/* Audio Controls Card */}
          <div className="bg-gray-800/60 rounded-xl p-3 border border-white/5 space-y-3">
            <div className="text-xs font-semibold text-gray-300 flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5 text-purple-400" /> Dual Audio Settings
            </div>
            <button
              onClick={toggleAudioMode}
              className={`w-full py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-between transition-colors ${
                audioMode === 'both'
                  ? 'bg-green-500/20 text-green-300 border border-green-500/30'
                  : 'bg-gray-700/80 text-gray-300 border border-white/10'
              }`}
            >
              <span>{audioMode === 'both' ? '🔊 Video + Room Sound' : '🎬 Video Sound Only'}</span>
              <span className="text-[10px] opacity-75">Switch</span>
            </button>
            {audioMode === 'both' && (
              <div>
                <div className="flex justify-between text-[11px] text-gray-400 mb-1">
                  <span>Room Mic Volume</span>
                  <span>{Math.round(roomVolume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={roomVolume}
                  onChange={e => setRoomVolume(parseFloat(e.target.value))}
                  className="w-full h-1 cursor-pointer rounded-full"
                  style={{
                    background: `linear-gradient(to right, #22c55e ${roomVolume * 100}%, #374151 ${roomVolume * 100}%)`
                  }}
                />
              </div>
            )}
          </div>

          {members.map(m => (
            <div key={m.id} className="flex items-center gap-3 bg-gray-800/60 rounded-xl p-3 border border-white/5">
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center font-bold text-sm flex-shrink-0">
                {m.username.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-medium text-sm truncate">
                  {m.username}
                  {m.id === socket.id && <span className="text-purple-400 text-xs ml-1">(you)</span>}
                </div>
                <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-2">
                  <span>{m.audioMode === 'both' ? '🔊 Video + Room' : '🎬 Video only'}</span>
                  {m.micActive && <span className="text-green-400">🎤 Mic on</span>}
                </div>
              </div>
              {isHost && m.id === socket.id && (
                <span className="text-sm">👑</span>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div className="h-screen bg-gray-950 flex flex-col overflow-hidden">
      {/* Hidden WebRTC Remote Audio Elements */}
      {Object.entries(remoteAudioStreams).map(([peerId, stream]) => (
        <RemoteAudioPlayer
          key={peerId}
          stream={stream}
          muted={audioMode === 'video-only'}
          volume={roomVolume}
        />
      ))}

      {/* ── Top Bar ───────────────────────────────────────────────────────── */}
      <header className="flex items-center justify-between px-3 sm:px-4 py-2 bg-gray-900/90 backdrop-blur border-b border-white/10 z-20 flex-shrink-0 gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <a href="/" className="font-bold text-purple-400 text-sm sm:text-base flex-shrink-0">🎬 LiveWatch</a>
          <div className="flex items-center gap-1.5 bg-gray-800 rounded-lg px-2 sm:px-3 py-1">
            <span className="text-xs text-gray-500 hidden sm:inline">Room:</span>
            <span className="font-mono font-bold text-purple-300 tracking-widest text-xs sm:text-sm">{roomId}</span>
            <button onClick={copyRoomId} className="text-gray-400 hover:text-white transition-colors ml-0.5">
              {copiedRoomId ? <Check className="w-3 h-3 text-green-400" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
          {isHost && (
            <span className="text-xs bg-yellow-500/15 text-yellow-300 border border-yellow-500/25 rounded-full px-2 py-0.5 flex-shrink-0 hidden sm:inline-block">
              👑 Host
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-gray-400 mr-1">
            <div className={`w-2 h-2 rounded-full flex-shrink-0 ${connected ? 'bg-green-400 animate-pulse' : 'bg-red-400'}`} />
            <span className="hidden sm:block">{members.length} watching</span>
          </div>

          {/* Dual Audio Quick Toggle */}
          <button
            onClick={toggleAudioMode}
            title={audioMode === 'video-only' ? 'Video sound only (click to hear room mic too)' : 'Video + Room sound (click for video only)'}
            className={`flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg transition-colors ${
              audioMode === 'both'
                ? 'bg-green-500/20 text-green-300 border border-green-500/30'
                : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
            }`}
          >
            <Headphones className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{audioMode === 'both' ? 'Video + Room' : 'Video Only'}</span>
          </button>

          {/* Mic Quick Toggle */}
          <button
            onClick={handleToggleMic}
            title={micActive ? 'Turn off mic' : 'Turn on mic'}
            className={`p-2 rounded-lg transition-colors ${
              micActive ? 'bg-red-500/25 text-red-300 border border-red-500/30' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
            }`}
          >
            {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          </button>

          <button
            onClick={() => { setShowMembers(!showMembers); setShowChat(false); }}
            className={`p-2 rounded-lg transition-colors ${showMembers ? 'bg-purple-600' : 'bg-gray-800 hover:bg-gray-700'}`}
          >
            <Users className="w-4 h-4" />
          </button>

          <button
            onClick={() => {
              const next = !showChat;
              setShowChat(next);
              setShowMembers(false);
              if (next) setUnreadCount(0);
            }}
            className={`relative p-2 rounded-lg transition-colors ${showChat ? 'bg-purple-600' : 'bg-gray-800 hover:bg-gray-700'}`}
          >
            <MessageCircle className="w-4 h-4" />
            {unreadCount > 0 && !showChat && (
              <span className="absolute -top-1 -right-1 bg-pink-500 text-white text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setShowVideoSource(true)}
            title="Change Video / Share VLC"
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium transition-colors"
          >
            <Settings className="w-4 h-4" />
            <span className="hidden sm:inline">Source</span>
          </button>
        </div>
      </header>

      {/* ── Main Content ──────────────────────────────────────────────────── */}
      <div className="flex-1 flex overflow-hidden">
        {/* ── Video Area ──────────────────────────────────────────────────── */}
        <div className="flex-1 flex flex-col relative bg-black min-w-0 overflow-hidden">
          <div
            ref={containerRef}
            className="relative flex-1 flex items-center justify-center bg-black"
            onMouseMove={resetControlsTimer}
            onTouchStart={resetControlsTimer}
            onClick={roomState.videoType === 'youtube' || isScreenActive ? undefined : togglePlay}
            style={{ cursor: showControls ? 'default' : 'none' }}
          >
            {/* 1. Screen / VLC Share Stream (or Remote Stream on Friends) */}
            {(roomState.videoType === 'screen' || Boolean(remoteScreenStream)) && isScreenActive ? (
              <div className="relative w-full h-full flex items-center justify-center" onClick={toggleScreenPlay}>
                <video
                  ref={screenVideoRef}
                  autoPlay
                  playsInline
                  muted={Boolean(localScreenStream) || muted}
                  className={`max-w-full max-h-full w-full h-full ${
                    videoFitMode === 'contain' ? 'object-contain' : videoFitMode === 'cover' ? 'object-cover' : 'object-fill'
                  }`}
                />
                <div className="absolute top-3 left-3 bg-black/70 backdrop-blur-md px-3 py-1.5 rounded-full text-xs text-green-300 flex items-center gap-2 border border-green-500/30 pointer-events-none shadow-lg">
                  <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                  <span>{localScreenStream ? 'Sharing VLC / Screen' : 'Friend’s VLC / Screen'}</span>
                  <span className="bg-green-500/20 text-green-300 text-[10px] font-bold px-1.5 py-0.5 rounded">HD 1080p</span>
                </div>
                {screenPaused && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[1px] pointer-events-none">
                    <div className="w-16 h-16 rounded-full bg-black/70 border border-white/20 flex items-center justify-center shadow-2xl">
                      <Play className="w-7 h-7 text-white fill-white ml-1" />
                    </div>
                  </div>
                )}
                {localScreenStream && (
                  <button
                    onClick={(e) => { e.stopPropagation(); stopScreenShare(); }}
                    className="absolute top-3 right-3 bg-red-600 hover:bg-red-500 text-white px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 z-10"
                  >
                    <MonitorOff className="w-3.5 h-3.5" /> Stop Sharing
                  </button>
                )}

                {/* Screen / VLC Controls Overlay */}
                <AnimatePresence>
                  {showControls && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 10 }}
                      transition={{ duration: 0.15 }}
                      className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent pt-12 pb-3 px-4 z-10"
                      onClick={e => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={toggleScreenPlay}
                            title={screenPaused ? 'Resume stream' : 'Pause stream'}
                            className="bg-white/10 hover:bg-white/20 rounded-lg p-2 transition-colors"
                          >
                            {screenPaused ? <Play className="w-5 h-5 fill-white" /> : <Pause className="w-5 h-5" />}
                          </button>

                          {!localScreenStream && (
                            <div className="flex items-center gap-2">
                              <button onClick={toggleMute} className="text-gray-300 hover:text-white transition-colors p-1">
                                {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                              </button>
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.05}
                                value={muted ? 0 : volume}
                                onChange={handleVolumeChange}
                                className="w-16 sm:w-24 h-1 cursor-pointer rounded-full"
                                style={{
                                  background: `linear-gradient(to right, #9333ea ${(muted ? 0 : volume) * 100}%, #374151 ${(muted ? 0 : volume) * 100}%)`
                                }}
                              />
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={cycleVideoFit}
                            title="Resize Video (Fit / Zoom / Stretch)"
                            className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-gray-700/80 hover:bg-gray-600 text-gray-200 transition-colors"
                          >
                            <Scaling className="w-3.5 h-3.5" />
                            <span>{videoFitMode === 'contain' ? 'Fit' : videoFitMode === 'cover' ? 'Zoom' : 'Stretch'}</span>
                          </button>

                          <button onClick={toggleFullscreen} className="p-1.5 rounded-lg bg-gray-700/80 hover:bg-gray-600 transition-colors">
                            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : roomState.videoType === 'youtube' && youtubeId ? (
              /* 2. YouTube Synced Player */
              <YouTubePlayer
                videoId={youtubeId}
                onPlayerReady={handleYTReady}
                onPlay={handleYTPlay}
                onPause={handleYTPause}
                onSeek={handleYTSeek}
                isUpdatingRef={isUpdatingRef}
              />
            ) : videoSrc ? (
              /* 3. HTML5 Video (Direct URL or Local File) */
              <video
                ref={videoRef}
                src={videoSrc}
                className={`max-w-full max-h-full w-full h-full ${
                  videoFitMode === 'contain' ? 'object-contain' : videoFitMode === 'cover' ? 'object-cover' : 'object-fill'
                }`}
                onPlay={handlePlay}
                onPause={handlePause}
                onSeeked={handleSeeked}
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={handleLoadedMetadata}
                onWaiting={() => setBuffering(true)}
                onCanPlay={handleLocalCanPlay}
                playsInline
              />
            ) : (
              /* 4. Empty / Local File Prompt State */
              <div className="flex flex-col items-center gap-4 text-gray-500 select-none p-6 text-center">
                <Film className="w-16 h-16 opacity-25 text-purple-400" />
                {localFilePrompt ? (
                  <>
                    <p className="text-base text-gray-300 font-medium">
                      Friend loaded local file: <span className="text-purple-300 font-mono">{localFilePrompt}</span>
                    </p>
                    <p className="text-xs text-gray-500 max-w-sm">
                      Select the same file from your device to watch in sync, or ask them to use Screen/VLC Share.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-lg text-gray-400">No video loaded yet</p>
                    <p className="text-xs text-gray-600">Play a YouTube link, direct URL, local file, or share VLC in Full HD</p>
                  </>
                )}
                <button
                  onClick={(e) => { e.stopPropagation(); setShowVideoSource(true); }}
                  className="bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white px-6 py-2.5 rounded-xl text-sm font-semibold transition-all shadow-lg shadow-purple-500/20"
                >
                  + Add Video or Share VLC
                </button>
              </div>
            )}

            {/* Buffering */}
            {buffering && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none">
                <div className="w-14 h-14 border-4 border-purple-500 border-t-transparent rounded-full animate-spin" />
              </div>
            )}

            {/* Video Controls Overlay (for HTML5 Video) */}
            {roomState.videoType !== 'youtube' && !isScreenActive && videoSrc && (
              <AnimatePresence>
                {showControls && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    transition={{ duration: 0.15 }}
                    className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent pt-16 pb-3 px-4"
                    onClick={e => e.stopPropagation()}
                  >
                    <div className="mb-3">
                      <input
                        type="range"
                        min={0}
                        max={duration || 100}
                        step={0.1}
                        value={currentTime}
                        onChange={handleSeekBarChange}
                        className="w-full h-1.5 cursor-pointer rounded-full"
                        style={{
                          background: `linear-gradient(to right, #9333ea ${duration ? (currentTime / duration) * 100 : 0}%, #374151 ${duration ? (currentTime / duration) * 100 : 0}%)`
                        }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <button
                          onClick={() => skipTime(-10)}
                          title="Back 10s"
                          className="bg-white/10 hover:bg-white/20 rounded-lg p-2 transition-colors flex-shrink-0"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                        <button
                          onClick={togglePlay}
                          className="bg-white/10 hover:bg-white/20 rounded-lg p-2 transition-colors flex-shrink-0"
                        >
                          {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
                        </button>
                        <button
                          onClick={() => skipTime(10)}
                          title="Forward 10s"
                          className="bg-white/10 hover:bg-white/20 rounded-lg p-2 transition-colors flex-shrink-0"
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>

                        <div className="flex items-center gap-2">
                          <button onClick={toggleMute} className="text-gray-300 hover:text-white transition-colors p-1">
                            {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={muted ? 0 : volume}
                            onChange={handleVolumeChange}
                            className="w-16 sm:w-24 h-1 cursor-pointer rounded-full"
                            style={{
                              background: `linear-gradient(to right, #9333ea ${(muted ? 0 : volume) * 100}%, #374151 ${(muted ? 0 : volume) * 100}%)`
                            }}
                          />
                        </div>

                        <span className="text-xs text-gray-300 font-mono hidden sm:block">
                          {formatTime(currentTime)} / {formatTime(duration)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={toggleAudioMode}
                          className={`hidden sm:flex items-center gap-1 text-xs px-2 py-1 rounded-lg transition-colors ${
                            audioMode === 'both'
                              ? 'bg-green-500/20 text-green-300 border border-green-500/30'
                              : 'bg-gray-700/80 text-gray-400 hover:text-white'
                          }`}
                        >
                          <Headphones className="w-3 h-3" />
                          <span>{audioMode === 'both' ? 'Video+Room' : 'Video only'}</span>
                        </button>

                        <button
                          onClick={handleToggleMic}
                          className={`p-1.5 rounded-lg transition-colors ${
                            micActive ? 'bg-red-500/25 text-red-300' : 'bg-gray-700/80 text-gray-400 hover:text-white'
                          }`}
                        >
                          {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                        </button>

                        <button
                          onClick={cycleVideoFit}
                          title="Resize Video (Fit / Zoom / Stretch)"
                          className="flex items-center gap-1 text-xs px-2 py-1.5 rounded-lg bg-gray-700/80 hover:bg-gray-600 text-gray-200 transition-colors"
                        >
                          <Scaling className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{videoFitMode === 'contain' ? 'Fit' : videoFitMode === 'cover' ? 'Zoom' : 'Stretch'}</span>
                        </button>

                        <button onClick={toggleFullscreen} className="p-1.5 rounded-lg bg-gray-700/80 hover:bg-gray-600 transition-colors">
                          {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </div>
        </div>

        {/* ── Sidebar (Desktop) ────────────────────────────────────────────── */}
        <AnimatePresence>
          {(showChat || showMembers) && !isMobile && (
            <motion.aside
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 320, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="bg-gray-900 border-l border-white/10 flex flex-col overflow-hidden"
              style={{ minWidth: 0 }}
            >
              <div className="flex border-b border-white/10 flex-shrink-0">
                <button
                  onClick={() => { setShowChat(true); setShowMembers(false); setUnreadCount(0); }}
                  className={`flex-1 py-3 text-sm font-medium transition-colors flex items-center justify-center gap-1.5 ${
                    showChat && !showMembers ? 'text-purple-400 border-b-2 border-purple-400 bg-purple-500/5' : 'text-gray-500 hover:text-gray-300'
                  }`}
                >
                  <MessageCircle className="w-4 h-4" />
                  Chat
                  {messages.length > 0 && <span className="text-xs bg-purple-500/30 text-purple-300 rounded-full px-1.5">{messages.length}</span>}
                </button>
                <button
                  onClick={() => { setShowMembers(true); setShowChat(false); }}
                  className={`flex-1 py-3 text-sm font-medium transition-colors flex items-center justify-center gap-1.5 ${
                    showMembers ? 'text-purple-400 border-b-2 border-purple-400 bg-purple-500/5' : 'text-gray-500 hover:text-gray-300'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  Members ({members.length})
                </button>
              </div>
              {sidebarContent}
            </motion.aside>
          )}
        </AnimatePresence>

        {/* ── Mobile Full-Screen Floating Transparent Chat ─────────────────── */}
        <AnimatePresence>
          {showChat && !showMembers && isMobile && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-x-0 bottom-0 z-30 pointer-events-none flex flex-col justify-end px-3 pb-3"
              style={{ maxHeight: '48vh' }}
            >
              {/* Floating translucent scrollable messages (5-7 visible, scroll up/down for history) */}
              <div
                className="overflow-y-auto overscroll-contain touch-pan-y space-y-2 mb-2.5 pr-1 max-h-[36vh] pointer-events-auto"
                style={{
                  maskImage: 'linear-gradient(to bottom, transparent 0%, black 10%, black 100%)',
                  WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 10%, black 100%)',
                }}
              >
                {messages.length === 0 && (
                  <div className="inline-block bg-black/45 backdrop-blur-md border border-white/10 rounded-2xl px-3.5 py-2 text-xs text-gray-300">
                    💬 Say hi to start chatting!
                  </div>
                )}
                {messages.map(msg => (
                  <div key={msg.id} className="flex items-start gap-1.5 chat-message-enter">
                    <div className={`inline-block max-w-[82%] rounded-2xl px-3.5 py-2 text-[13px] leading-snug backdrop-blur-md shadow-md break-words ${
                      msg.username === username
                        ? 'bg-purple-600/75 text-white border border-purple-400/30'
                        : 'bg-black/60 text-gray-100 border border-white/15'
                    }`}>
                      <span className={`font-semibold mr-1.5 ${msg.username === username ? 'text-purple-200' : 'text-purple-300'}`}>
                        {msg.username}:
                      </span>
                      <span>{msg.message}</span>
                    </div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              {/* Compact translucent input bar (no ugly focus box) */}
              <div className="flex items-center gap-2 pointer-events-auto bg-black/70 backdrop-blur-md border border-white/20 focus-within:border-purple-400/60 focus-within:bg-black/80 rounded-full px-3.5 py-1.5 shadow-xl transition-colors">
                <input
                  type="text"
                  placeholder="Chat while watching..."
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
                  className="flex-1 bg-transparent text-sm text-white placeholder-gray-400 outline-none focus:outline-none py-1"
                  maxLength={500}
                />
                <button
                  onClick={sendMessage}
                  disabled={!chatInput.trim()}
                  className="bg-purple-600 hover:bg-purple-500 disabled:opacity-30 text-white p-2 rounded-full transition-colors flex-shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setShowChat(false)}
                  title="Hide chat"
                  className="text-gray-400 hover:text-white p-1.5 rounded-full transition-colors flex-shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Mobile Members Sheet ─────────────────────────────────────────── */}
        <AnimatePresence>
          {showMembers && isMobile && (
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 300 }}
              className="fixed inset-x-0 bottom-0 h-[55vh] bg-gray-900/95 backdrop-blur-xl border-t border-white/10 flex flex-col z-30 rounded-t-2xl"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 flex-shrink-0">
                <span className="text-sm font-semibold text-purple-300 flex items-center gap-1.5">
                  <Users className="w-4 h-4" /> Members ({members.length}) &amp; Audio
                </span>
                <button onClick={() => setShowMembers(false)} className="text-gray-400 hover:text-white p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
              {sidebarContent}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── Video Source Modal ────────────────────────────────────────────── */}
      <AnimatePresence>
        {showVideoSource && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setShowVideoSource(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              className="bg-gray-900 border border-white/10 rounded-t-2xl sm:rounded-2xl p-6 w-full sm:max-w-md shadow-2xl max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-5">
                <h3 className="text-lg font-bold">🎬 Choose Video Source</h3>
                <button onClick={() => setShowVideoSource(false)} className="text-gray-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-5">
                {/* 1. URL */}
                <div>
                  <label className="text-sm text-gray-300 mb-2 flex items-center gap-2 font-medium">
                    <LinkIcon className="w-4 h-4 text-purple-400" /> YouTube or Direct Video URL
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      placeholder="https://youtube.com/watch?v=... or .mp4 URL"
                      value={videoInput}
                      onChange={e => setVideoInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleVideoSubmit()}
                      className="flex-1 bg-gray-800 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-purple-500 transition-colors"
                      autoFocus
                    />
                    <button
                      onClick={handleVideoSubmit}
                      disabled={!videoInput.trim()}
                      className="bg-purple-600 hover:bg-purple-500 disabled:opacity-30 text-white px-4 rounded-xl transition-colors"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-white/10" />
                  <span className="text-xs text-gray-500">or</span>
                  <div className="flex-1 h-px bg-white/10" />
                </div>

                {/* 2. VLC / Screen Share */}
                <div>
                  <label className="text-sm text-gray-300 mb-2 flex items-center gap-2 font-medium">
                    <MonitorUp className="w-4 h-4 text-pink-400" /> Stream VLC Media Player / Screen (Full HD)
                  </label>
                  <button
                    onClick={handleStartScreenShare}
                    className="w-full bg-gradient-to-r from-purple-600/20 to-pink-600/20 hover:from-purple-600/30 hover:to-pink-600/30 border border-purple-500/30 rounded-xl p-4 text-left transition-all flex items-center gap-3"
                  >
                    <MonitorUp className="w-8 h-8 text-pink-400 flex-shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-white">Share VLC Window or Screen</div>
                      <div className="text-xs text-gray-400 mt-0.5">Open VLC on your system &amp; stream 1080p60 + audio directly to your friend!</div>
                    </div>
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-white/10" />
                  <span className="text-xs text-gray-500">or</span>
                  <div className="flex-1 h-px bg-white/10" />
                </div>

                {/* 3. Local Video (Stream Live to All OR Sync Same File) */}
                <div>
                  <label className="text-sm text-gray-300 mb-2 flex items-center gap-2 font-medium">
                    <Upload className="w-4 h-4 text-purple-400" /> Local Video / Movie File
                  </label>
                  <label className="block cursor-pointer mb-2.5">
                    <input type="file" accept="video/*,audio/*" onChange={(e) => handleLocalFile(e, true)} className="hidden" />
                    <div className="bg-gradient-to-r from-purple-600/25 to-pink-600/25 hover:from-purple-600/35 hover:to-pink-600/35 border border-purple-500/40 rounded-xl p-4 text-left transition-all">
                      <div className="text-sm font-semibold text-white">🎬 Stream Movie Live to All (Full Sync)</div>
                      <div className="text-xs text-gray-300 mt-0.5">Select any movie from your device — streams live to all friends with 100% Play/Pause/Seek sync!</div>
                    </div>
                  </label>
                  <label className="block cursor-pointer">
                    <input type="file" accept="video/*,audio/*" onChange={(e) => handleLocalFile(e, false)} className="hidden" />
                    <div className="border border-dashed border-white/15 hover:border-purple-500/50 rounded-xl p-3 text-center transition-colors hover:bg-purple-500/5">
                      <p className="text-xs text-gray-400 font-medium">Or play local file (if both friends have the same file)</p>
                    </div>
                  </label>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Notification Toast ────────────────────────────────────────────── */}
      <AnimatePresence>
        {notification && (
          <motion.div
            initial={{ opacity: 0, y: 60, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 60, scale: 0.9 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-gray-800 border border-white/15 text-white px-5 py-2.5 rounded-full text-sm shadow-xl z-50 pointer-events-none whitespace-nowrap"
          >
            {notification}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
