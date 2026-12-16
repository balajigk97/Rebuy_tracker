'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode, useMemo } from 'react';
import { FirebaseApp } from 'firebase/app';
import { Firestore } from 'firebase/firestore';
import { Auth, User, getRedirectResult, onIdTokenChanged } from 'firebase/auth';
import { errorEmitter } from './error-emitter';
import { isAdminGoogleUser } from '@/lib/ledger';

interface FirebaseProviderProps {
  children: ReactNode;
  firebaseApp: FirebaseApp;
  firestore: Firestore;
  auth: Auth;
}

interface UserAuthState {
  user: User | null;
  isAdmin: boolean;
  isUserLoading: boolean;
  userError: Error | null;
}

interface FirebaseContextState {
  firebaseApp: FirebaseApp;
  firestore: Firestore;
  auth: Auth;
  user: User | null;
  isAdmin: boolean;
  isUserLoading: boolean;
  userError: Error | null;
}

const FirebaseContext = createContext<FirebaseContextState | undefined>(undefined);

export const FirebaseProvider: React.FC<FirebaseProviderProps> = ({ children, firebaseApp, firestore, auth }) => {
  const [userAuthState, setUserAuthState] = useState<UserAuthState>({
    user: null,
    isAdmin: false,
    isUserLoading: true,
    userError: null,
  });

  useEffect(() => {
    let active = true;
    const updateAuthState = async (firebaseUser: User | null) => {
      if (!firebaseUser) {
        if (active) setUserAuthState({ user: null, isAdmin: false, isUserLoading: false, userError: null });
        return;
      }
      try {
        const token = await firebaseUser.getIdTokenResult();
        if (active) {
          setUserAuthState({
            user: firebaseUser,
            isAdmin: token.claims.admin === true || isAdminGoogleUser(firebaseUser),
            isUserLoading: false,
            userError: null,
          });
        }
      } catch (error) {
        if (active) {
          setUserAuthState({
            user: firebaseUser,
            isAdmin: isAdminGoogleUser(firebaseUser),
            isUserLoading: false,
            userError: error instanceof Error ? error : new Error(String(error)),
          });
        }
      }
    };
    const unsubscribe = onIdTokenChanged(
      auth,
      firebaseUser => { void updateAuthState(firebaseUser); },
      error => setUserAuthState({ user: null, isAdmin: false, isUserLoading: false, userError: error })
    );
    void getRedirectResult(auth).catch((error: unknown) => {
      errorEmitter.emit(
        'auth-error',
        error instanceof Error ? error : new Error(String(error))
      );
    });
    const handleAuthError = (error: Error) => {
      if (active) {
        setUserAuthState(current => ({
          ...current,
          isUserLoading: false,
          userError: error,
        }));
      }
    };
    errorEmitter.on('auth-error', handleAuthError);
    return () => {
      active = false;
      unsubscribe();
      errorEmitter.off('auth-error', handleAuthError);
    };
  }, [auth]);

  const contextValue = useMemo(() => ({
    firebaseApp,
    firestore,
    auth,
    user: userAuthState.user,
    isAdmin: userAuthState.isAdmin,
    isUserLoading: userAuthState.isUserLoading,
    userError: userAuthState.userError,
  }), [firebaseApp, firestore, auth, userAuthState]);

  return <FirebaseContext.Provider value={contextValue}>{children}</FirebaseContext.Provider>;
};

export const useFirebase = () => {
  const context = useContext(FirebaseContext);
  if (!context) throw new Error('useFirebase must be used within FirebaseProvider');
  return context;
};

export const useUser = () => {
  const { user, isAdmin, isUserLoading, userError } = useFirebase();
  return { user, isAdmin, isUserLoading, userError };
};
