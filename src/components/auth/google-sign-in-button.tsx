"use client";

import { useState } from "react";
import { GoogleAuthProvider, signInWithPopup, signInWithRedirect } from "firebase/auth";
import { FirebaseError } from "firebase/app";
import { Check, LogIn } from "lucide-react";
import { useFirebase } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";

function getSignInErrorMessage(error: unknown) {
  if (!(error instanceof FirebaseError)) {
    return "Please try again or choose another Google account.";
  }

  switch (error.code) {
    case "auth/operation-not-allowed":
      return "Google sign-in is disabled for this Firebase project. Enable Google in Firebase Console under Authentication > Sign-in method.";
    case "auth/unauthorized-domain":
      return "This site is not authorized for sign-in. Add localhost under Firebase Console > Authentication > Settings > Authorized domains.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in popup. Allow popups for this site and try again.";
    case "auth/popup-closed-by-user":
      return "The sign-in popup was closed before sign-in completed.";
    default:
      return `Sign-in failed (${error.code}). Please try again or choose another Google account.`;
  }
}

export function GoogleSignInButton() {
  const { auth, user } = useFirebase();
  const { toast } = useToast();
  const [isSigningIn, setIsSigningIn] = useState(false);
  const googleUser = user?.providerData.some(provider => provider.providerId === "google.com");

  const handleSignIn = async () => {
    if (!auth) return;
    setIsSigningIn(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      try {
        await signInWithPopup(auth, provider);
      } catch (popupError) {
        if (
          popupError instanceof FirebaseError &&
          (popupError.code === "auth/popup-blocked" ||
            popupError.code === "auth/operation-not-supported-in-this-environment")
        ) {
          await signInWithRedirect(auth, provider);
          return;
        }
        throw popupError;
      }
    } catch (error) {
      console.error("Google sign-in failed:", error);
      toast({
        title: "Google sign-in failed",
        description: getSignInErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsSigningIn(false);
    }
  };

  return (
    <Button
      type="button"
      variant={googleUser ? "outline" : "secondary"}
      className="w-full"
      onClick={handleSignIn}
      disabled={!auth || isSigningIn}
    >
      {googleUser ? <Check className="mr-2 h-4 w-4" /> : <LogIn className="mr-2 h-4 w-4" />}
      {isSigningIn ? "Signing in..." : googleUser ? `Switch Google account${user?.email ? ` (${user.email})` : ""}` : "Sign in with Google"}
    </Button>
  );
}
