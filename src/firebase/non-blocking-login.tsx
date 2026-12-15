'use client';
import {
  Auth, // Import Auth type for type hinting
  signInAnonymously,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  // Assume getAuth and app are initialized elsewhere
} from 'firebase/auth';
import { errorEmitter } from './error-emitter';

const anonymousSignInAttempts = new WeakMap<Auth, Promise<void>>();
/** Initiate anonymous sign-in (non-blocking). */
export function initiateAnonymousSignIn(authInstance: Auth): void {
  if (authInstance.currentUser || anonymousSignInAttempts.has(authInstance)) return;

  const attempt = signInAnonymously(authInstance)
    .then(() => undefined)
    .catch((error: unknown) => {
      console.error('Anonymous sign-in failed:', error);
      errorEmitter.emit(
        'auth-error',
        error instanceof Error ? error : new Error(String(error))
      );
    })
    .finally(() => anonymousSignInAttempts.delete(authInstance));

  anonymousSignInAttempts.set(authInstance, attempt);
}

/** Initiate email/password sign-up (non-blocking). */
export function initiateEmailSignUp(authInstance: Auth, email: string, password: string): void {
  // CRITICAL: Call createUserWithEmailAndPassword directly. Do NOT use 'await createUserWithEmailAndPassword(...)'.
  createUserWithEmailAndPassword(authInstance, email, password);
  // Code continues immediately. Auth state change is handled by onAuthStateChanged listener.
}

/** Initiate email/password sign-in (non-blocking). */
export function initiateEmailSignIn(authInstance: Auth, email: string, password: string): void {
  // CRITICAL: Call signInWithEmailAndPassword directly. Do NOT use 'await signInWithEmailAndPassword(...)'.
  signInWithEmailAndPassword(authInstance, email, password);
  // Code continues immediately. Auth state change is handled by onAuthStateChanged listener.
}
