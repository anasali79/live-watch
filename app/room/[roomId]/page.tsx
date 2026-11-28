import { Suspense } from 'react';
import RoomPageInner from './RoomPageInner';

export default function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 border-4 border-purple-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-gray-400">Loading room...</p>
        </div>
      </div>
    }>
      <RoomPageInner params={params} />
    </Suspense>
  );
}
