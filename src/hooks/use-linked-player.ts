'use client';

import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import { isVerifiedGoogleUser } from '@/lib/ledger';

export type LinkedPlayerAccount = {
  uid: string;
  nameKey: string;
  name: string;
  email: string;
};

export function useLinkedPlayerAccount() {
  const { firestore, user } = useFirebase();
  const isGoogle = isVerifiedGoogleUser(user);
  const uid = isGoogle ? user?.uid : null;
  const [linkedAccount, setLinkedAccount] = useState<LinkedPlayerAccount | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(uid));

  useEffect(() => {
    if (!firestore || !uid) {
      setLinkedAccount(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsubscribe = onSnapshot(
      doc(firestore, 'playerAccounts', uid),
      snapshot => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          setLinkedAccount({
            uid,
            nameKey: String(data.nameKey ?? ''),
            name: String(data.name ?? ''),
            email: String(data.email ?? ''),
          });
        } else {
          setLinkedAccount(null);
        }
        setIsLoading(false);
      },
      error => {
        console.warn('Could not load linked player account:', error);
        setLinkedAccount(null);
        setIsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [firestore, uid]);

  return { linkedAccount, isLoading };
}
