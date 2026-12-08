import { Navigate, useLocation } from "react-router-dom";
import { useMe } from "../api/queries";

export function Splash({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="splash">
      <div className="splash__spinner" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function RequireAuth({
  children,
  admin = false,
}: {
  children: React.ReactNode;
  admin?: boolean;
}) {
  const me = useMe();
  const location = useLocation();

  if (me.isLoading) return <Splash label="Checking your session…" />;
  if (me.isError || !me.data) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }
  if (admin && me.data.user.role !== "admin") {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}
