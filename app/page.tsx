'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { generateRoomId } from '@/lib/types';
import { motion } from 'framer-motion';
import { Play, Users, Zap, Shield, Monitor, Smartphone } from 'lucide-react';

export default function HomePage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [roomId, setRoomId] = useState('');
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [error, setError] = useState('');

  const handleStart = () => {
    if (!username.trim()) {
      setError('Please enter your name');
      return;
    }
    if (mode === 'join' && !roomId.trim()) {
      setError('Please enter a Room ID');
      return;
    }
    setError('');
    const id = mode === 'create' ? generateRoomId() : roomId.trim().toUpperCase();
    const params = new URLSearchParams({ username: username.trim(), mode });
    router.push(`/room/${id}?${params}`);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-950 via-purple-950/20 to-gray-950 flex flex-col">
      {/* Header */}
      <header className="border-b border-white/10 px-6 py-4 flex items-center justify-between backdrop-blur-sm">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center">
            <Play className="w-4 h-4 text-white fill-white" />
          </div>
          <span className="font-bold text-xl bg-gradient-to-r from-purple-400 to-pink-400 bg-clip-text text-transparent">
            LiveWatch
          </span>
        </div>
        <span className="text-xs text-gray-500 hidden sm:block">Watch together. Feel together. ✨</span>
      </header>

      {/* Hero */}
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
          {/* Left: Info */}
          <motion.div
            initial={{ opacity: 0, x: -40 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.6 }}
            className="space-y-8"
          >
            <div className="space-y-4">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
                className="inline-flex items-center gap-2 bg-purple-500/10 border border-purple-500/30 rounded-full px-4 py-1.5 text-sm text-purple-300"
              >
                <Zap className="w-3.5 h-3.5" />
                Real-time sync. Zero lag.
              </motion.div>
              <h1 className="text-5xl sm:text-6xl font-black leading-tight">
                Watch{' '}
                <span className="bg-gradient-to-r from-purple-400 via-pink-400 to-red-400 bg-clip-text text-transparent">
                  Together
                </span>
                <br />
                from Anywhere
              </h1>
              <p className="text-gray-400 text-lg leading-relaxed max-w-md">
                Perfectly synced movies, music & videos with your long-distance friends.
                One pause pauses for everyone. Real-time chat. Dual audio control.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {[
                { icon: Zap, title: 'Real-time Sync', desc: 'Frame-perfect play/pause sync' },
                { icon: Users, title: 'Group Watch', desc: 'Invite friends with a room code' },
                { icon: Shield, title: 'Dual Audio', desc: 'Video sound + room mic option' },
                { icon: Monitor, title: 'Multi-source', desc: 'YouTube, URL, or local files' },
              ].map((f, i) => (
                <motion.div
                  key={f.title}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2 + i * 0.1 }}
                  className="bg-white/5 border border-white/10 rounded-xl p-4 hover:bg-white/8 transition-colors"
                >
                  <f.icon className="w-5 h-5 text-purple-400 mb-2" />
                  <div className="font-semibold text-sm">{f.title}</div>
                  <div className="text-xs text-gray-500 mt-0.5">{f.desc}</div>
                </motion.div>
              ))}
            </div>

            <div className="flex items-center gap-4 text-sm text-gray-500">
              <div className="flex items-center gap-1.5">
                <Monitor className="w-4 h-4" />
                Desktop
              </div>
              <div className="flex items-center gap-1.5">
                <Smartphone className="w-4 h-4" />
                Mobile
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                Full HD quality
              </div>
            </div>
          </motion.div>

          {/* Right: Join/Create Form */}
          <motion.div
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
          >
            <div className="bg-gray-900/80 backdrop-blur-xl border border-white/10 rounded-2xl p-8 shadow-2xl">
              <h2 className="text-2xl font-bold mb-6">Get Started</h2>

              {/* Mode Tabs */}
              <div className="flex bg-gray-800 rounded-xl p-1 mb-6">
                {(['create', 'join'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => { setMode(m); setError(''); }}
                    className={`flex-1 py-2.5 rounded-lg text-sm font-medium transition-all ${
                      mode === m
                        ? 'bg-gradient-to-r from-purple-600 to-pink-600 text-white shadow-lg'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    {m === 'create' ? '🎬 Create Room' : '🔗 Join Room'}
                  </button>
                ))}
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm text-gray-400 mb-2">Your Name</label>
                  <input
                    type="text"
                    placeholder="Enter your name..."
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleStart()}
                    maxLength={30}
                    className="w-full bg-gray-800 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all"
                  />
                </div>

                {mode === 'join' && (
                  <div>
                    <label className="block text-sm text-gray-400 mb-2">Room ID</label>
                    <input
                      type="text"
                      placeholder="e.g. ABC123"
                      value={roomId}
                      onChange={(e) => setRoomId(e.target.value.toUpperCase())}
                      onKeyDown={(e) => e.key === 'Enter' && handleStart()}
                      maxLength={6}
                      className="w-full bg-gray-800 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all font-mono text-lg tracking-widest"
                    />
                  </div>
                )}

                {error && (
                  <p className="text-red-400 text-sm bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                    {error}
                  </p>
                )}

                <button
                  onClick={handleStart}
                  className="w-full bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white font-semibold py-3.5 rounded-xl transition-all transform hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-purple-500/25"
                >
                  {mode === 'create' ? '🚀 Create Watch Room' : '▶️ Join Room'}
                </button>
              </div>

              <p className="text-xs text-gray-600 text-center mt-4">
                No account needed · 100% free · Works on all devices
              </p>
            </div>
          </motion.div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/5 px-6 py-4 text-center text-xs text-gray-700">
        LiveWatch – Built for long-distance friends 💜
      </footer>
    </div>
  );
}
