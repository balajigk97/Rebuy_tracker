'use client';

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useFirebase, initiateAnonymousSignIn } from '@/firebase';
import { collection, query, where, getDocs, writeBatch, Timestamp } from 'firebase/firestore';
import { PlaceHolderImages } from '@/lib/placeholder-images';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { RoleSelector } from '@/components/auth/role-selector';
import { GameProvider } from '@/contexts/game-context';
import { Trophy } from 'lucide-react';
import { InstallAppButton } from '@/components/shared/install-app-button';

function HomePageContent() {
  const { auth, firestore, user, isAdmin, isUserLoading } = useFirebase();
  const bgImage = PlaceHolderImages.find((img) => img.id === 'login-bg');
  const didInitAuth = useRef(false);
  const didCleanup = useRef(false);

  useEffect(() => {
    if (didInitAuth.current) return;
    if (auth && firestore && !user && !isUserLoading) {
      didInitAuth.current = true;
      initiateAnonymousSignIn(auth);
    }
  }, [auth, firestore, user, isUserLoading]);

  useEffect(() => {
    if (!firestore || !user || !isAdmin || didCleanup.current) return;
    didCleanup.current = true;
    const cleanupExpired = async () => {
      try {
        const now = Timestamp.now();
        const q = query(collection(firestore, 'tables'), where('expireAt', '<=', now));
        const snapshot = await getDocs(q);
        for (const tableDoc of snapshot.docs) {
          const batch = writeBatch(firestore);
          const playersSnap = await getDocs(collection(tableDoc.ref, 'players'));
          playersSnap.docs.forEach(d => batch.delete(d.ref));
          const settlementsSnap = await getDocs(collection(tableDoc.ref, 'settlements'));
          settlementsSnap.docs.forEach(d => batch.delete(d.ref));
          batch.delete(tableDoc.ref);
          await batch.commit();
        }
      } catch (err) {
        console.error('Expired game cleanup failed:', err);
      }
    };
    cleanupExpired();
  }, [firestore, user, isAdmin]);

  if (isUserLoading || !user) {
    return (
      <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden p-4">
        {bgImage && (
          <Image
            src={bgImage.imageUrl}
            alt={bgImage.description}
            fill
            priority
            className="object-cover -z-10 brightness-[.25]"
            data-ai-hint={bgImage.imageHint}
          />
        )}
        <div className="text-center text-primary-foreground">
          <h1 className="text-2xl font-bold">Connecting...</h1>
          <p>Initializing your session...</p>
        </div>
      </main>
    );
  }

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden p-4">
      {bgImage && (
        <Image
          src={bgImage.imageUrl}
          alt={bgImage.description}
          fill
          priority
          className="object-cover -z-10 brightness-[.25]"
          data-ai-hint={bgImage.imageHint}
        />
      )}
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <h1 className="text-4xl font-headline text-primary-foreground">Rebuy Tracker</h1>
          <p className="text-accent">Join the game as a player or a dealer.</p>
        </div>

        <Card className="bg-card/80 backdrop-blur-sm border-white/20">
          <CardHeader>
            <CardTitle>Join Game</CardTitle>
            <CardDescription>Select your role to continue.</CardDescription>
          </CardHeader>
          <CardContent>
            <RoleSelector />
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="ghost" asChild className="text-primary-foreground/70 hover:text-primary-foreground">
            <Link href="/stats">
              <Trophy className="h-4 w-4 mr-2" />
              Hall of Fame
            </Link>
          </Button>
          <InstallAppButton />
        </div>
      </div>
    </main>
  );
}

export default function HomePage() {
    return (
        <GameProvider>
            <HomePageContent />
        </GameProvider>
    )
}
