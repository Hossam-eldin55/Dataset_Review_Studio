import { Link } from "react-router-dom";
import { AppShell } from "../components/AppShell";

export function NotFoundPage() {
  return (
    <AppShell>
      <div className="admin-page">
        <section className="panel workspace__empty">
          <p className="eyebrow">404</p>
          <h1>Page not found</h1>
          <p className="muted">The page you were looking for does not exist.</p>
          <Link className="button button--primary" to="/">
            Back to review
          </Link>
        </section>
      </div>
    </AppShell>
  );
}
