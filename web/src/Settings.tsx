import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  type Catalog,
  catalog,
  type Dashboard,
  dashboard,
  refreshCatalog,
  system,
  type SystemStatus,
} from "./api.ts";
import { formatDate } from "./utils/format.ts";

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail?: React.ReactNode;
}) {
  return (
    <section className="stat">
      <p className="eyebrow">{label}</p>
      <strong className="tnum">{value}</strong>
      {detail ? <p className="muted">{detail}</p> : null}
    </section>
  );
}

export function SettingsPage() {
  const [data, setData] = useState<Dashboard>();
  const [catalogData, setCatalogData] = useState<Catalog>();
  const [systemData, setSystemData] = useState<SystemStatus>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      const [dash, cat, sys] = await Promise.all([
        dashboard(),
        catalog().catch(() => undefined),
        system(),
      ]);
      setData(dash);
      if (cat) setCatalogData(cat);
      setSystemData(sys);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not load settings data",
      );
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshCatalog();
      await load();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Catalog refresh failed",
      );
    } finally {
      setRefreshing(false);
    }
  };

  const timezone = systemData?.timezone ?? data?.timezone ?? "America/New_York";

  return (
    <main className="detailPage">
      <Link className="backLink" to="/">
        ← Dashboard
      </Link>
      <header>
        <div className="headerTitleGroup">
          <p className="eyebrow">SETTINGS</p>
          <h1>Settings</h1>
        </div>
      </header>

      {error && <p className="notice error" role="alert">{error}</p>}

      {!data || !systemData
        ? (
          <section className="skeleton detailSkeleton">
            Loading settings…
          </section>
        )
        : (
          <>
            <section className="section">
              <div className="sectionHead">
                <h2>Catalog Management</h2>
              </div>
              <div className="stats detailStats">
                <Stat
                  label="Catalog status"
                  value={catalogData ? "OK" : "Not initialized"}
                  detail={catalogData
                    ? `Refreshed ${
                      formatDate(
                        catalogData.fetchedAt,
                        timezone,
                      )
                    }`
                    : "Run a refresh to initialize"}
                />
                <Stat
                  label="Years"
                  value={catalogData ? catalogData.years.length : 0}
                  detail="Catalog years"
                />
                <Stat
                  label="Makes / Models"
                  value={catalogData ? catalogData.makeModels.length : 0}
                  detail="Make-model combinations"
                />
                <Stat
                  label="Parts"
                  value={catalogData ? catalogData.parts.length : 0}
                  detail="Catalog parts"
                />
              </div>
              <div className="actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={refresh}
                >
                  {refreshing ? "Refreshing…" : "Refresh catalog"}
                </button>
                <Link
                  className="buttonLink quiet"
                  to={`/watches/new`}
                >
                  Create saved search
                </Link>
              </div>
            </section>

            <section className="section">
              <div className="sectionHead">
                <h2>System & Notification Queue Health</h2>
              </div>
              <div className="stats detailStats">
                <Stat
                  label="Timezone"
                  value={timezone}
                  detail={data.summary.lastRunAt
                    ? `Last run ${
                      formatDate(
                        data.summary.lastRunAt,
                        timezone,
                      )
                    }`
                    : "No runs yet"}
                />
                <Stat
                  label="Delivered"
                  value={typeof systemData.notifications?.delivered === "number"
                    ? systemData.notifications.delivered
                    : 0}
                  detail="Notification deliveries"
                />
                <Stat
                  label="Processing"
                  value={typeof systemData.notifications?.processing ===
                      "number"
                    ? systemData.notifications.processing
                    : 0}
                  detail="In-flight notifications"
                />
                <Stat
                  label="Pending"
                  value={data.summary.pendingNotificationCount}
                  detail="Queued for delivery"
                />
              </div>
            </section>

            <section className="section">
              <div className="sectionHead">
                <h2>Diff & Alert Noise Preferences</h2>
              </div>
              <p className="muted">
                Control which field changes trigger &ldquo;Modified&rdquo;
                alerts. URL / CDN mirror rotations (photo, image, and quote
                links) are ignored so they do not flood your notification feed.
              </p>
              <div className="panel form">
                <label className="check">
                  <input
                    type="checkbox"
                    defaultChecked
                    readOnly
                  />
                  Ignore URL / CDN mirror churn (imageUrl, photoUrl, quoteUrl)
                </label>
                <p className="muted">
                  Substantive changes &mdash; price, grade, condition, stock
                  number, and description &mdash; still trigger alerts.
                </p>
              </div>
            </section>
          </>
        )}
    </main>
  );
}
