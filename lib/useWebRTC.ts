'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { Socket } from 'socket.io-client';
import { Member } from './types';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.relay.metered.ca:80' },
    {
      urls: 'turn:standard.relay.metered.ca:80',
      username: 'e8dd65b92f6214954b383882',
      credential: 'uWdWNmkhvyqTWx38',
    },
    {
      urls: 'turn:standard.relay.metered.ca:443?transport=tcp',
      username: 'e8dd65b92f6214954b383882',
      credential: 'uWdWNmkhvyqTWx38',
    },
  ],
  iceCandidatePoolSize: 10,
};

interface UseWebRTCProps {
  socket: Socket;
  roomId: string;
  members: Member[];
  inRoom: boolean;
}

export function useWebRTC({ socket, roomId, members, inRoom }: UseWebRTCProps) {
  const [micActive, setMicActive] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const audioPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const screenPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  // Queue ICE candidates that arrive before setRemoteDescription completes
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection, key: string) => {
    const queue = pendingIceRef.current.get(key);
    if (!queue || queue.length === 0) return;
    pendingIceRef.current.delete(key);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidate
      }
    }
  }, []);

  const createPeer = useCallback(
    (peerId: string, kind: 'audio' | 'screen', initiator: boolean) => {
      const peersMap = kind === 'audio' ? audioPeersRef.current : screenPeersRef.current;
      const key = `${kind}:${peerId}`;
      const existing = peersMap.get(peerId);
      if (existing) {
        existing.close();
      }
      pendingIceRef.current.delete(key);

      const pc = new RTCPeerConnection(ICE_SERVERS);
      peersMap.set(peerId, pc);

      // Attach local tracks if available
      if (kind === 'audio' && micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, micStreamRef.current!);
        });
      } else if (kind === 'screen' && screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((track) => {
          if (track.kind === 'video') {
            try {
              track.contentHint = 'motion';
            } catch {}
          }
          const sender = pc.addTrack(track, screenStreamRef.current!);
          if (track.kind === 'video') {
            setTimeout(async () => {
              try {
                const params = sender.getParameters();
                if (!params.encodings || params.encodings.length === 0) {
                  params.encodings = [{}];
                }
                params.encodings[0].maxBitrate = 8_000_000;
                params.encodings[0].maxFramerate = 60;
                params.degradationPreference = 'maintain-resolution';
                await sender.setParameters(params);
              } catch {
                // fallback if unsupported
              }
            }, 100);
          }
        });
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          socket.emit('webrtc-ice-candidate', {
            to: peerId,
            candidate: e.candidate,
            kind,
          });
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0] || new MediaStream([e.track]);
        if (kind === 'audio') {
          setRemoteAudioStreams((prev) => ({ ...prev, [peerId]: stream }));
        } else {
          // Force new reference so React effect always re-attaches srcObject
          setRemoteScreenStream(new MediaStream(stream.getTracks()));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          if (kind === 'audio') {
            setRemoteAudioStreams((prev) => {
              const next = { ...prev };
              delete next[peerId];
              return next;
            });
          } else if (initiator && screenStreamRef.current) {
            // Auto-retry failed screen connection once
            setTimeout(() => {
              if (screenStreamRef.current && peersMap.get(peerId) === pc) {
                createPeer(peerId, 'screen', true);
              }
            }, 1000);
          }
        }
      };

      if (initiator) {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (pc.localDescription) {
              socket.emit('webrtc-offer', {
                to: peerId,
                offer: pc.localDescription,
                kind,
              });
            }
          })
          .catch(() => {});
      }

      return pc;
    },
    [socket]
  );

  // Signaling listeners
  useEffect(() => {
    if (!inRoom) return;

    const handleOffer = async ({
      from,
      offer,
      kind,
    }: {
      from: string;
      offer: RTCSessionDescriptionInit;
      kind: 'audio' | 'screen';
    }) => {
      const pc = createPeer(from, kind, false);
      const key = `${kind}:${from}`;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        await flushPendingIce(pc, key);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc-answer', {
          to: from,
          answer: pc.localDescription,
          kind,
        });
      } catch {
        // ignore signaling race
      }
    };

    const handleAnswer = async ({
      from,
      answer,
      kind,
    }: {
      from: string;
      answer: RTCSessionDescriptionInit;
      kind: 'audio' | 'screen';
    }) => {
      const peersMap = kind === 'audio' ? audioPeersRef.current : screenPeersRef.current;
      const pc = peersMap.get(from);
      const key = `${kind}:${from}`;
      if (pc && pc.signalingState !== 'stable') {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
          await flushPendingIce(pc, key);
        } catch {
          // ignore
        }
      }
    };

    const handleIce = async ({
      from,
      candidate,
      kind,
    }: {
      from: string;
      candidate: RTCIceCandidateInit;
      kind: 'audio' | 'screen';
    }) => {
      const peersMap = kind === 'audio' ? audioPeersRef.current : screenPeersRef.current;
      const pc = peersMap.get(from);
      const key = `${kind}:${from}`;
      if (!pc || !pc.remoteDescription) {
        const list = pendingIceRef.current.get(key) || [];
        list.push(candidate);
        pendingIceRef.current.set(key, list);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore
      }
    };

    const handleMemberJoined = ({ socketId }: { socketId?: string }) => {
      if (!socketId || socketId === socket.id) return;
      if (micStreamRef.current) {
        createPeer(socketId, 'audio', true);
      }
      if (screenStreamRef.current) {
        createPeer(socketId, 'screen', true);
      }
    };

    const handleRequestStream = ({ from }: { from: string }) => {
      if (!from || from === socket.id) return;
      if (micStreamRef.current) {
        createPeer(from, 'audio', true);
      }
      if (screenStreamRef.current) {
        createPeer(from, 'screen', true);
      }
    };

    const handleMemberLeft = ({ socketId }: { socketId?: string }) => {
      if (!socketId) return;
      audioPeersRef.current.get(socketId)?.close();
      audioPeersRef.current.delete(socketId);
      screenPeersRef.current.get(socketId)?.close();
      screenPeersRef.current.delete(socketId);
      setRemoteAudioStreams((prev) => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
    };

    const handleScreenStopped = () => {
      setRemoteScreenStream(null);
      screenPeersRef.current.forEach((pc) => pc.close());
      screenPeersRef.current.clear();
    };

    socket.on('webrtc-offer', handleOffer);
    socket.on('webrtc-answer', handleAnswer);
    socket.on('webrtc-ice-candidate', handleIce);
    socket.on('member-joined', handleMemberJoined);
    socket.on('request-stream', handleRequestStream);
    socket.on('member-left', handleMemberLeft);
    socket.on('screen-share-stopped', handleScreenStopped);

    // Ask existing peers for any active streams once we are ready
    socket.emit('request-stream', { roomId });

    return () => {
      socket.off('webrtc-offer', handleOffer);
      socket.off('webrtc-answer', handleAnswer);
      socket.off('webrtc-ice-candidate', handleIce);
      socket.off('member-joined', handleMemberJoined);
      socket.off('request-stream', handleRequestStream);
      socket.off('member-left', handleMemberLeft);
      socket.off('screen-share-stopped', handleScreenStopped);
    };
  }, [inRoom, roomId, socket, createPeer, flushPendingIce]);

  // Toggle Mic (Room / Outside Sound)
  const toggleMic = useCallback(async () => {
    if (micActive) {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      audioPeersRef.current.forEach((pc) => pc.close());
      audioPeersRef.current.clear();
      setMicActive(false);
      socket.emit('mic-status-change', { roomId, micActive: false });
      return false;
    } else {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;
      setMicActive(true);
      socket.emit('mic-status-change', { roomId, micActive: true });

      members.forEach((m) => {
        if (m.id !== socket.id) {
          createPeer(m.id, 'audio', true);
        }
      });
      return true;
    }
  }, [micActive, members, roomId, socket, createPeer]);

  // Stop Screen / Stream Share
  const stopScreenShare = useCallback(() => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    screenPeersRef.current.forEach((pc) => pc.close());
    screenPeersRef.current.clear();
    setLocalScreenStream(null);
    setScreenSharing(false);
    socket.emit('screen-share-stopped', { roomId });
  }, [roomId, socket]);

  // Broadcast any custom MediaStream (used for Local Movie Stream with Full Sync)
  const startCustomStream = useCallback(
    (stream: MediaStream) => {
      screenPeersRef.current.forEach((pc) => pc.close());
      screenPeersRef.current.clear();
      screenStreamRef.current = stream;
      setLocalScreenStream(stream);
      setScreenSharing(true);

      members.forEach((m) => {
        if (m.id !== socket.id) {
          createPeer(m.id, 'screen', true);
        }
      });
    },
    [members, socket, createPeer]
  );

  // Start Screen / VLC Share (Full HD 1080p60 + System Audio, with cross-browser fallback)
  const startScreenShare = useCallback(async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 60 },
        },
        audio: true,
      });
    } catch {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
    }

    screenStreamRef.current = stream;
    setLocalScreenStream(stream);
    setScreenSharing(true);

    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      stopScreenShare();
    });

    socket.emit('video-change', {
      roomId,
      videoUrl: 'screen-share',
      videoType: 'screen',
    });

    members.forEach((m) => {
      if (m.id !== socket.id) {
        createPeer(m.id, 'screen', true);
      }
    });

    return stream;
  }, [members, roomId, socket, createPeer, stopScreenShare]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioPeersRef.current.forEach((pc) => pc.close());
      screenPeersRef.current.forEach((pc) => pc.close());
    };
  }, []);

  return {
    micActive,
    toggleMic,
    screenSharing,
    startScreenShare,
    startCustomStream,
    stopScreenShare,
    localScreenStream,
    remoteScreenStream,
    remoteAudioStreams,
  };
}
