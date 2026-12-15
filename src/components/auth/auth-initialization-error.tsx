"use client";

import { FirebaseError } from "firebase/app";
import { useFirebase } from "@/firebase/provider";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

function getErrorMessage(error: Error) {
  if (error instanceof FirebaseError && error.code === "auth/admin-restricted-operation") {
    return "Anonymous sign-in is disabled for this Firebase project. Enable Anonymous under Firebase Console > Authentication > Sign-in method, or continue with Google if Google sign-in is enabled.";
  }

  if (error instanceof FirebaseError && error.code === "auth/operation-not-allowed") {
    return "Google sign-in is disabled for this Firebase project. Enable Google under Firebase Console > Authentication > Sign-in method.";
  }

  if (error instanceof FirebaseError && error.code === "auth/unauthorized-domain") {
    return "This site is not authorized for sign-in. Add localhost under Firebase Console > Authentication > Settings > Authorized domains.";
  }

  if (error instanceof FirebaseError) {
    return `Firebase sign-in failed (${error.code}). Check your Authentication settings and try again.`;
  }

  return "The app could not initialize your session. Check your connection and Firebase Authentication settings, then retry.";
}

export function AuthInitializationError() {
  const { user, userError } = useFirebase();

  if (!userError || (user && !user.isAnonymous)) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/90 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Session setup failed</CardTitle>
          <CardDescription>{getErrorMessage(userError)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <GoogleSignInButton />
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => window.location.reload()}
          >
            Retry
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
