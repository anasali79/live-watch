// Custom Node.js server: Next.js + Socket.io
const { createServer } = require('http');
const { parse } = require('url');
const next = require('next');
const { Server } = require('socket.io');

const dev = process.env.NODE_ENV !== 'production';
const hostname = '0.0.0.0';
const port = parseInt(process.env.PORT || '3000', 10);

const app = next({ dev, hostname: 'localhost', port });
const handle = app.getRequestHandler();

// In-memory room state
const rooms = new Map();

function normRoom(id) {
  return String(id || '').trim().toUpperCase();
}

function getElapsedTime(room) {
  if (!room) return 0;
  if (room.isPlaying) {
    const elapsed = (Date.now() - room.lastUpdated) / 1000;
    return room.currentTime + elapsed * (room.playbackRate || 1);
  }
  return room.currentTime;
}

function getMembersList(room) {
  return Array.from(room.members.entries()).map(([id, data]) => ({
    id,
    ...data,
  }));
}

function getPublicState(room) {
  return {
    videoUrl: room.videoUrl,
    videoType: room.videoType,
    localFileName: room.localFileName || '',
    isPlaying: room.isPlaying,
    currentTime: room.currentTime,
    playbackRate: room.playbackRate || 1,
  };
}

app.prepare().then(() => {
  const httpServer = createServer((req, res) => {
    const parsedUrl = parse(req.url, true);
    handle(req, res, parsedUrl);
  });

  const io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
    pingInterval: 10000,
    pingTimeout: 5000,
    perMessageDeflate: false,
  });

  io.on('connection', (socket) => {
    console.log(`[Socket] Connected: ${socket.id}`);

    // ─── ROOM MANAGEMENT ───────────────────────────────────────────────────
    socket.on('create-room', ({ roomId: rawRoomId, username }) => {
      const roomId = normRoom(rawRoomId);
      if (!roomId) return;
      let room = rooms.get(roomId);
      if (!room) {
        room = {
          videoUrl: '',
          videoType: 'url', // 'url' | 'youtube' | 'local' | 'screen'
          localFileName: '',
          isPlaying: false,
          currentTime: 0,
          playbackRate: 1,
          lastUpdated: Date.now(),
          host: socket.id,
          members: new Map(),
          messages: [],
        };
        rooms.set(roomId, room);
        console.log(`[Room] Created: ${roomId} by ${username}`);
      }

      const alreadyIn = room.members.has(socket.id);
      room.members.set(socket.id, {
        username,
        audioMode: room.members.get(socket.id)?.audioMode || 'both',
        micActive: room.members.get(socket.id)?.micActive || false,
      });
      socket.join(roomId);

      socket.emit('room-joined', {
        roomId,
        isHost: room.host === socket.id,
        members: getMembersList(room),
        state: {
          ...getPublicState(room),
          currentTime: getElapsedTime(room),
        },
        messages: room.messages,
      });

      if (!alreadyIn && room.members.size > 1) {
        socket.to(roomId).emit('member-joined', {
          members: getMembersList(room),
          username,
          socketId: socket.id,
        });
      }
    });

    socket.on('join-room', ({ roomId: rawRoomId, username }) => {
      const roomId = normRoom(rawRoomId);
      const room = rooms.get(roomId);
      if (!room) {
        socket.emit('error', { message: `Room "${roomId}" not found. Ask the host to share a valid Room ID.` });
        return;
      }

      const alreadyIn = room.members.has(socket.id);
      room.members.set(socket.id, {
        username,
        audioMode: room.members.get(socket.id)?.audioMode || 'both',
        micActive: room.members.get(socket.id)?.micActive || false,
      });
      socket.join(roomId);

      const currentState = {
        ...getPublicState(room),
        currentTime: getElapsedTime(room),
      };

      socket.emit('room-joined', {
        roomId,
        isHost: room.host === socket.id,
        members: getMembersList(room),
        state: currentState,
        messages: room.messages,
      });

      if (!alreadyIn) {
        socket.to(roomId).emit('member-joined', {
          members: getMembersList(room),
          username,
          socketId: socket.id,
        });
        console.log(`[Room] ${username} joined ${roomId}`);
      }
    });

    // ─── VIDEO CONTROL SYNC ─────────────────────────────────────────────────
    socket.on('video-play', ({ roomId, currentTime }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.isPlaying = true;
      room.currentTime = currentTime;
      room.lastUpdated = Date.now();
      socket.to(roomId).emit('sync-play', { currentTime });
    });

    socket.on('video-pause', ({ roomId, currentTime }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.isPlaying = false;
      room.currentTime = currentTime;
      room.lastUpdated = Date.now();
      socket.to(roomId).emit('sync-pause', { currentTime });
    });

    socket.on('video-seek', ({ roomId, currentTime }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.currentTime = currentTime;
      room.lastUpdated = Date.now();
      socket.to(roomId).emit('sync-seek', { currentTime });
    });

    socket.on('video-change', ({ roomId, videoUrl, videoType, localFileName }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.videoUrl = videoType === 'local' ? '' : videoUrl;
      room.videoType = videoType;
      room.localFileName = localFileName || '';
      room.isPlaying = false;
      room.currentTime = 0;
      room.lastUpdated = Date.now();
      socket.to(roomId).emit('sync-video-change', {
        videoUrl: room.videoUrl,
        videoType,
        localFileName: room.localFileName,
      });
    });

    socket.on('playback-rate', ({ roomId, rate }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      room.playbackRate = rate;
      socket.to(roomId).emit('sync-playback-rate', { rate });
    });

    // ─── AUDIO MODE & MIC STATUS ────────────────────────────────────────────
    socket.on('audio-mode-change', ({ roomId, audioMode }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      const member = room.members.get(socket.id);
      if (member) {
        member.audioMode = audioMode;
        io.to(roomId).emit('members-updated', { members: getMembersList(room) });
      }
    });

    socket.on('mic-status-change', ({ roomId, micActive }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      const member = room.members.get(socket.id);
      if (member) {
        member.micActive = micActive;
        io.to(roomId).emit('members-updated', { members: getMembersList(room) });
      }
    });

    // ─── WEBRTC SIGNALING (Room Mic Audio & VLC/Screen Stream) ──────────────
    socket.on('webrtc-offer', ({ to, offer, kind }) => {
      io.to(to).emit('webrtc-offer', { from: socket.id, offer, kind });
    });

    socket.on('webrtc-answer', ({ to, answer, kind }) => {
      io.to(to).emit('webrtc-answer', { from: socket.id, answer, kind });
    });

    socket.on('webrtc-ice-candidate', ({ to, candidate, kind }) => {
      io.to(to).emit('webrtc-ice-candidate', { from: socket.id, candidate, kind });
    });

    socket.on('request-stream', ({ roomId: rawRoomId }) => {
      const roomId = normRoom(rawRoomId);
      socket.to(roomId).emit('request-stream', { from: socket.id });
    });

    socket.on('screen-share-stopped', ({ roomId }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.videoType === 'screen') {
        room.videoType = 'url';
        room.videoUrl = '';
      }
      socket.to(roomId).emit('screen-share-stopped', { from: socket.id });
    });

    // ─── CHAT ───────────────────────────────────────────────────────────────
    socket.on('chat-message', ({ roomId, message, username, timestamp }) => {
      const room = rooms.get(roomId);
      if (!room) return;
      const msg = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, username, message, timestamp };
      room.messages.push(msg);
      if (room.messages.length > 200) room.messages.shift();
      io.to(roomId).emit('chat-message', msg);
    });

    // ─── DISCONNECT ─────────────────────────────────────────────────────────
    socket.on('disconnecting', () => {
      for (const roomId of socket.rooms) {
        if (roomId === socket.id) continue;
        const room = rooms.get(roomId);
        if (!room) continue;
        const member = room.members.get(socket.id);
        const username = member?.username || 'Unknown';
        room.members.delete(socket.id);

        if (room.members.size === 0) {
          rooms.delete(roomId);
          console.log(`[Room] Deleted empty room: ${roomId}`);
        } else {
          if (room.host === socket.id) {
            room.host = room.members.keys().next().value;
            io.to(roomId).emit('host-changed', { hostId: room.host });
          }
          io.to(roomId).emit('member-left', {
            members: getMembersList(room),
            username,
            socketId: socket.id,
          });
        }
      }
    });

    socket.on('disconnect', () => {
      console.log(`[Socket] Disconnected: ${socket.id}`);
    });
  });

  httpServer.listen(port, hostname, () => {
    console.log(`\n🚀 LiveWatch running at http://localhost:${port} (listening on ${hostname}:${port})\n`);
  });
});
