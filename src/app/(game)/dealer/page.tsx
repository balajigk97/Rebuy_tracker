'use client';

import { Suspense, useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { DealerView } from '@/components/dashboard/dealer-view';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useGame } from '@/contexts/game-context';

function useDealerPassword() {
  const { tableInfo } = useGame();
  const envPassword = process.env.NEXT_PUBLIC_DEALER_PASSWORD;
  return tableInfo?.pin || envPassword || 'test1234';
}

function DealerPageContent() {
  const searchParams = useSearchParams();
  const tableId = searchParams.get('table') || 'default';
  const sessionKey = `dealerAuthenticated:${tableId}`;
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isClient, setIsClient] = useState(false);
  const dealerPassword = useDealerPassword();

  useEffect(() => {
    setIsClient(true);
    setPassword('');
    setError('');
    try {
        const sessionAuth = sessionStorage.getItem(sessionKey);
        setIsAuthenticated(sessionAuth === 'true');
    } catch (e) {
        console.error("Could not access sessionStorage.", e);
        setIsAuthenticated(false);
    }
  }, [sessionKey]);

  useEffect(() => {
    if (isAuthenticated && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, [isAuthenticated]);

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (password === dealerPassword) {
      setError('');
      try {
        sessionStorage.setItem(sessionKey, 'true');
        setIsAuthenticated(true);
      } catch (e) {
        console.error("Could not set item in sessionStorage.", e);
        setError("Could not save session. Please try again.")
      }
    } else {
      setError('Incorrect password. Please try again.');
    }
  };

  if (!isClient) {
    return null;
  }

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-full">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Dealer Access</CardTitle>
            <CardDescription>
              Please enter the password to access the dealer dashboard.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <Input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full">
                Enter
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <DealerView />;
}

export default function DealerPage() {
  return (
    <Suspense>
      <DealerPageContent />
    </Suspense>
  );
}
