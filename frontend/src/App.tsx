import { BrowserRouter } from "react-router-dom";

import { AuthProvider } from "./auth";
import { LiveProvider } from "./live";
import { useAuth } from "./hooks/useAuth";

import ErrorBoundary from "./components/common/ErrorBoundary";
import AuthLogo from "./components/auth/AuthLogo";
import Button from "./components/ui/Button";
import PageLoader from "./components/common/PageLoader";
import AppRoutes from "./routes/AppRoutes";

function ApplicationContent() {
  const { user, ready, restoreFailed, retrySession } = useAuth();

  if (!ready || restoreFailed) {
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-white px-6 text-center">
        <div className="w-full max-w-sm">
          <AuthLogo />
          {restoreFailed ? (
            <div role="alert" className="mt-6">
              <h1 className="text-xl font-semibold">We couldn’t connect</h1>
              <p className="mb-5 mt-2 text-sm text-neutral-600">
                Check your connection and try again.
              </p>
              <Button onClick={() => void retrySession()}>Try again</Button>
            </div>
          ) : (
            <PageLoader fullScreen={false} size="sm" message="Checking your session…" />
          )}
        </div>
      </main>
    );
  }

  // Public routes do not require live restaurant data.
  if (!user) {
    return <AppRoutes />;
  }

  // Reconnect live data when the user session changes.
  return (
    <LiveProvider key={`${user.username}-${user.role}`}>
      <AppRoutes />
    </LiveProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <ApplicationContent />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}