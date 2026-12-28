import { useLayoutEffect } from "react";
import { useNavigate, type To } from "react-router-dom";

// Replace the entry before paint so the browser never shows an empty auth guard.
// The router is already mounted while AuthProvider checks the initial session.
export default function SessionRedirect({ to, state }: { to: To; state?: unknown }) {
  const navigate = useNavigate();
  useLayoutEffect(() => {
    navigate(to, { replace: true, state });
  }, [navigate, to, state]);
  return null;
}
