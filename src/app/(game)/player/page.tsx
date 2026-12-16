'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { PlayerView } from '@/components/dashboard/player-view';
import { useGame } from '@/contexts/game-context';
import { Button } from '@/components/ui/button';
import { ShieldX, ArrowLeft } from 'lucide-react';
import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { useFirebase } from '@/firebase';
import { FirebaseError } from 'firebase/app';
import { doc, onSnapshot } from 'firebase/firestore';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { normalizePlayerName } from '@/lib/settlement';
import { requestPlayerLinkDirect } from '@/lib/ledger';
import { useLinkedPlayerAccount } from '@/hooks/use-linked-player';

function getLinkErrorMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') {
      return 'Could not submit your account link request. Make sure you are signed in with a verified Google account and this player name is not already linked.';
    }
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Could not request an account link. Please try again.';
}

function PlayerPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const name = searchParams.get('name');
  const tableId = searchParams.get('table');
  const { createPlayer, players, isLoading, tableInfo } = useGame();
  const { firestore, user, isUserLoading } = useFirebase();
  const { linkedAccount, isLoading: isLinkedAccountLoading } = useLinkedPlayerAccount();
  const didCreateKeyRef = useRef<string | null>(null);
  const [claimAttempt, setClaimAttempt] = useState(0);
  const [linkState, setLinkState] = useState<'checking' | 'pending' | 'approved' | 'rejected' | 'error'>('checking');
  const [linkError, setLinkError] = useState('');
  const isGoogleUser = user?.providerData.some(provider => provider.providerId === 'google.com') ?? false;
  const userUid = user?.uid;
  const normalizedTarget = name ? normalizePlayerName(name) : '';
  const accountMismatch = Boolean(
    linkedAccount && normalizedTarget && linkedAccount.nameKey !== normalizedTarget
  );

  useEffect(() => {
    if (!name || !tableId || !isGoogleUser || isLoading || isLinkedAccountLoading || accountMismatch) return;
    const createKey = `${tableId}:${normalizedTarget}`;
    if (didCreateKeyRef.current === createKey) return;
    const exists = players?.some(
      p => p.id === normalizedTarget || normalizePlayerName(p.name) === normalizedTarget
    );
    if (!exists) {
      didCreateKeyRef.current = createKey;
      void createPlayer(name);
    }
  }, [name, normalizedTarget, tableId, isGoogleUser, isLoading, isLinkedAccountLoading, accountMismatch, players, createPlayer]);

  const player = players?.find(
    p => p.id === normalizedTarget || normalizePlayerName(p.name) === normalizedTarget
  );
  const playerId = player?.id;
  const playerCanonicalName = player?.name;

  useEffect(() => {
    if (!tableId || !playerId || !playerCanonicalName || !userUid || !user || !isGoogleUser || !firestore || isLinkedAccountLoading || accountMismatch) return;

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    setLinkState('checking');
    setLinkError('');

    requestPlayerLinkDirect(firestore, user, tableId, playerId, playerCanonicalName, {
      resubmitIfRejected: claimAttempt > 0,
    }).then(result => {
      if (cancelled) return;
      if (result.status === 'approved') {
        setLinkState('approved');
        return;
      }
      if (result.status === 'rejected') {
        setLinkError('The admin rejected this account link. Contact the dealer if this is a mistake.');
        setLinkState('rejected');
        return;
      }
      setLinkState('pending');
      if (result.requestId) {
        unsubscribe = onSnapshot(
          doc(firestore, 'playerLinkRequests', result.requestId),
          snapshot => {
            const status = snapshot.data()?.status;
            if (status === 'approved') setLinkState('approved');
            if (status === 'rejected') {
              setLinkError('The admin rejected this account link. Contact the dealer if this is a mistake.');
              setLinkState('rejected');
            }
          },
          error => {
            console.warn('Error watching player link request:', error);
            setLinkError('Could not check the account-link request.');
            setLinkState('error');
          }
        );
      }
    }).catch(error => {
      if (cancelled) return;
      console.warn('Error requesting player account link:', error);
      setLinkError(getLinkErrorMessage(error));
      setLinkState('error');
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [tableId, playerId, playerCanonicalName, userUid, isGoogleUser, firestore, isLinkedAccountLoading, accountMismatch, claimAttempt]);

  if (!name || !tableId) {
    return (
      <div className="flex-1 flex items-center justify-center text-center py-10">
        <div className="space-y-4">
          <h2 className="text-2xl font-semibold">
            {!name ? 'Player Name Missing' : 'Table Missing'}
          </h2>
          <p className="text-muted-foreground mt-2">
            Please join a table as a player from the home page.
          </p>
          <Button variant="outline" onClick={() => router.push('/')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Home
          </Button>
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

  if (isLinkedAccountLoading) {
    return (
      <div className="flex-1 flex items-center justify-center text-center py-10">
        <p className="text-muted-foreground">Checking your linked player account...</p>
      </div>
    );
  }

  if (accountMismatch && linkedAccount) {
    return (
      <Card className="mx-auto w-full max-w-md border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <ShieldX className="h-5 w-5" /> Account Already Linked
          </CardTitle>
          <CardDescription>
            Your Google account ({user?.email ?? 'signed-in account'}) is already linked to{' '}
            <strong>{linkedAccount.name}</strong>. You cannot join as <strong>{name}</strong> with
            this account.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Button
            className="w-full"
            onClick={() => {
              try { localStorage.setItem('poker_player_name', linkedAccount.name); } catch {}
              router.replace(`/player?table=${encodeURIComponent(tableId)}&name=${encodeURIComponent(linkedAccount.name)}`);
            }}
          >
            Join as {linkedAccount.name}
          </Button>
          <GoogleSignInButton />
          <Button variant="outline" className="w-full" onClick={() => router.push('/')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Home
          </Button>
        </CardContent>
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
            {linkState === 'pending' && `Your request to link ${player.name} is waiting for admin approval.`}
            {(linkState === 'error' || linkState === 'rejected') && linkError}
          </CardDescription>
        </CardHeader>
        {(linkState === 'error' || linkState === 'rejected') && (
          <CardContent className="space-y-2">
            <Button variant="outline" onClick={() => { setLinkState('checking'); setClaimAttempt(attempt => attempt + 1); }}>Try again</Button>
            <GoogleSignInButton />
          </CardContent>
        )}
      </Card>
    );
  }

  return <PlayerView playerName={player.name} />;
}


export default function PlayerPage() {
  return (
    // Suspense is required for pages that use `useSearchParams`.
    <Suspense>
      <PlayerPageContent />
    </Suspense>
  );
}
