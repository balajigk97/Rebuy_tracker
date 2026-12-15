'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { PlayerView } from '@/components/dashboard/player-view';
import { useGame } from '@/contexts/game-context';
import { Button } from '@/components/ui/button';
import { ShieldX, ArrowLeft } from 'lucide-react';
import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { useFirebase } from '@/firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function PlayerPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const name = searchParams.get('name');
  const tableId = searchParams.get('table');
  const { createPlayer, players, isLoading, tableInfo } = useGame();
  const { firebaseApp, firestore, user, isUserLoading } = useFirebase();
  const didCreateKeyRef = useRef<string | null>(null);
  const claimKeyRef = useRef<string | null>(null);
  const [claimAttempt, setClaimAttempt] = useState(0);
  const [linkState, setLinkState] = useState<'checking' | 'pending' | 'approved' | 'rejected' | 'error'>('checking');
  const [linkError, setLinkError] = useState('');
  const isGoogleUser = user?.providerData.some(provider => provider.providerId === 'google.com') ?? false;

  useEffect(() => {
    if (!name || !isGoogleUser || isLoading) return;
    const createKey = `${tableId ?? ''}:${name}`;
    if (didCreateKeyRef.current === createKey) return;
    const exists = players?.some(p => p.name === name);
    if (!exists) {
      didCreateKeyRef.current = createKey;
      void createPlayer(name);
    }
  }, [name, tableId, isGoogleUser, isLoading, players, createPlayer]);

  const player = players?.find(p => p.name === name);

  useEffect(() => {
    if (!name || !tableId || !player || !user || !isGoogleUser || !firebaseApp || !firestore) return;
    const claimKey = `${user.uid}:${tableId}:${player.id}`;
    if (claimKeyRef.current === claimKey) return;
    claimKeyRef.current = claimKey;

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    setLinkState('checking');
    const requestLink = httpsCallable<
      { tableId: string; playerId: string },
      { status: 'approved' | 'pending'; requestId?: string }
    >(getFunctions(firebaseApp), 'requestPlayerLink');

    requestLink({ tableId, playerId: player.id }).then(result => {
      if (cancelled) return;
      if (result.data.status === 'approved') {
        setLinkState('approved');
        return;
      }
      setLinkState('pending');
      if (result.data.requestId) {
        unsubscribe = onSnapshot(
          doc(firestore, 'playerLinkRequests', result.data.requestId),
          snapshot => {
            const status = snapshot.data()?.status;
            if (status === 'approved') setLinkState('approved');
            if (status === 'rejected') {
              setLinkError('The admin rejected this account link. Contact the dealer if this is a mistake.');
              setLinkState('rejected');
            }
          },
          error => {
            console.error('Error watching player link request:', error);
            setLinkError('Could not check the account-link request.');
            setLinkState('error');
          }
        );
      }
    }).catch(error => {
      if (cancelled) return;
      console.error('Error requesting player account link:', error);
      setLinkError(error instanceof Error ? error.message : 'Could not request an account link.');
      setLinkState('error');
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [name, tableId, player, user, isGoogleUser, firebaseApp, firestore, claimAttempt]);

  if (!name) {
    return (
      <div className="flex-1 flex items-center justify-center text-center py-10">
        <div>
          <h2 className="text-2xl font-semibold">Player Name Missing</h2>
          <p className="text-muted-foreground mt-2">
            Please join as a player from the home page.
          </p>
        </div>
      </div>
    );
  }

  if (isUserLoading) {
    return (
      <div className="flex-1 flex items-center justify-center text-center py-10">
        <p className="text-muted-foreground">Connecting...</p>
      </div>
    );
  }

  if (!isGoogleUser) {
    return (
      <Card className="mx-auto w-full max-w-md">
        <CardHeader>
          <CardTitle>Sign in to continue</CardTitle>
          <CardDescription>Use your Google account to securely link your player profile.</CardDescription>
        </CardHeader>
        <CardContent><GoogleSignInButton /></CardContent>
      </Card>
    );
  }

  if (!isLoading && !player && tableInfo?.isSettled) {
    return (
      <div className="flex-1 flex items-center justify-center text-center py-10">
        <div className="space-y-4">
          <ShieldX className="h-12 w-12 mx-auto text-destructive opacity-60" />
          <h2 className="text-2xl font-semibold">Game Has Ended</h2>
          <p className="text-muted-foreground mt-2 max-w-sm">
            This game has been settled. New players cannot join.<br />
            Only existing players can view settlement results.
          </p>
          <Button variant="outline" onClick={() => router.push('/')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Home
          </Button>
        </div>
      </div>
    );
  }

  if (isLoading || !player) {
    return (
      <div className="flex-1 flex items-center justify-center text-center py-10">
        <div>
          <h2 className="text-2xl font-semibold">Joining game...</h2>
          <p className="text-muted-foreground mt-2">
            Your stats will appear here shortly.
          </p>
        </div>
      </div>
    );
  }

  if (linkState !== 'approved') {
    return (
      <Card className="mx-auto w-full max-w-md">
        <CardHeader>
          <CardTitle>{linkState === 'error' || linkState === 'rejected' ? 'Account link unavailable' : 'Player account link'}</CardTitle>
          <CardDescription>
            {linkState === 'checking' && 'Checking your account link...'}
            {linkState === 'pending' && `Your request to link ${name} is waiting for admin approval.`}
            {(linkState === 'error' || linkState === 'rejected') && linkError}
          </CardDescription>
        </CardHeader>
        {(linkState === 'error' || linkState === 'rejected') && (
          <CardContent className="space-y-2">
            <Button variant="outline" onClick={() => { claimKeyRef.current = null; setLinkState('checking'); setClaimAttempt(attempt => attempt + 1); }}>Try again</Button>
            <GoogleSignInButton />
          </CardContent>
        )}
      </Card>
    );
  }

  return <PlayerView playerName={name} />;
}


export default function PlayerPage() {
  return (
    // Suspense is required for pages that use `useSearchParams`.
    <Suspense>
      <PlayerPageContent />
    </Suspense>
  );
}
