export interface Member {
  id: string;
  username: string;
  audioMode: 'video-only' | 'both';
  micActive?: boolean;
}

export interface ChatMessage {
  id: string | number;
  username: string;
  message: string;
  timestamp: number;
}

export interface RoomState {
  videoUrl: string;
  videoType: 'url' | 'youtube' | 'local' | 'screen';
  localFileName?: string;
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
}

export interface Room {
  roomId: string;
  isHost: boolean;
  members: Member[];
  state: RoomState;
  messages: ChatMessage[];
}

export function extractYouTubeId(url: string): string | null {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([^&\n?#]+)/,
    /youtube\.com\/shorts\/([^&\n?#]+)/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return null;
}

export function detectVideoType(url: string): 'youtube' | 'url' | 'local' {
  if (!url) return 'url';
  if (url.includes('youtube.com') || url.includes('youtu.be')) return 'youtube';
  return 'url';
}

export function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function generateRoomId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < 6; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}
