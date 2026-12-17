import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  markAllRead,
  markRead,
  type Notification,
  notifications,
  refreshUnreadCount,
  system,
  type Watch,
  watches,
} from "./api.ts";
import { formatDate, formatFieldLabel } from "./utils/format.ts";

const date = (value: string, timezone: string) => formatDate(value, timezone);

const joined = (...parts: Array<string | undefined>) =>
  parts.filter(Boolean).join(" · ");

export function Inbox() {
  const [params, setParams] = useSearchParams();
  const all = params.get("status") === "all";
  const watchId = params.get("watchId") ?? "";
  const typeFilter = params.get("type") ?? "";
  const [data, setData] = useState<
    { items: Notification[]; unreadCount: number }
  >();
  const [watchItems, setWatchItems] = useState<Watch[]>([]);
  const [timezone, setTimezone] = useState("America/New_York");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setData(
        await notifications({
          all,
          watchId: watchId || undefined,
          type: typeFilter || undefined,
        }),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load notifications.",
      );
    }
  }, [all, watchId, typeFilter]);

  useEffect(() => {
    load();
    watches().then(setWatchItems).catch(() => undefined);
    system().then((value) => setTimezone(value.timezone)).catch(() =>
      undefined
    );
  }, [load]);

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next);
  };

  const markOne = async (id: string) => {
    setBusy(id);
    try {
      await markRead(id);
      refreshUnreadCount();
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not mark part as read.",
      );
    } finally {
      setBusy(undefined);
    }
  };

  const markVisibleRead = async () => {
    setBusy("visible");
    try {
      await Promise.all(
        (data?.items.filter((item) => !item.readAt) ?? []).map((item) =>
          markRead(item.id)
        ),
      );
      refreshUnreadCount();
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not mark parts as read.",
      );
    } finally {
      setBusy(undefined);
    }
  };

  const markModifiedRead = async () => {
    setBusy("modified");
    try {
      await Promise.all(
        (data?.items.filter(
          (item) => !item.readAt && item.eventType === "listing_updated",
        ) ?? []).map((item) => markRead(item.id)),
      );
      refreshUnreadCount();
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not mark parts as read.",
      );
    } finally {
      setBusy(undefined);
    }
  };

  const markAll = async () => {
    setBusy("all");
    try {
      await markAllRead(watchId || undefined);
      refreshUnreadCount();
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not mark parts as read.",
      );
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <main className="inbox">
      <header>
        <div className="headerTitleGroup">
          <p className="eyebrow">NOTIFICATIONS</p>
          <h1>New Parts</h1>
          <p className="muted">
            {data
              ? data.unreadCount
                ? `${data.unreadCount} unread notification${
                  data.unreadCount === 1 ? "" : "s"
                }`
                : "No unread parts"
              : "Loading unread count…"}
          </p>
        </div>
        {data?.unreadCount
          ? (
            <div className="headerActions">
              <details className="overflowMenu">
                <summary
                  className="overflowMenuTrigger"
                  aria-label="Mark read options"
                >
                  {busy === "all"
                    ? "Marking read…"
                    : watchId
                    ? "Mark all read for this search"
                    : `Mark all ${data.unreadCount} as read`}
                </summary>
                <ul className="overflowMenuList">
                  <li>
                    <button
                      type="button"
                      className="overflowMenuItem"
                      disabled={busy === "visible"}
                      onClick={() => markVisibleRead()}
                    >
                      {busy === "visible"
                        ? "Marking visible…"
                        : "Mark visible as read"}
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      className="overflowMenuItem"
                      disabled={busy === "modified"}
                      onClick={() => markModifiedRead()}
                    >
                      {busy === "modified"
                        ? "Marking modified…"
                        : "Mark all Modified as read"}
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      className="overflowMenuItem danger"
                      disabled={busy === "all"}
                      onClick={() => markAll()}
                    >
                      {data.unreadCount > 20
                        ? `Mark all ${data.unreadCount} as read`
                        : `Mark all ${data.unreadCount} as read`}
                    </button>
                  </li>
                </ul>
              </details>
            </div>
          )
          : null}
      </header>

      <section className="panel inboxControls">
        <div
          className="tabs"
          role="tablist"
          aria-label="Notification status"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!all}
            className={!all ? "activeTab" : ""}
            onClick={() => update("status", "")}
          >
            Unread
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={all}
            className={all ? "activeTab" : ""}
            onClick={() => update("status", "all")}
          >
            All
          </button>
        </div>
        <label>
          Type
          <select
            value={typeFilter}
            onChange={(event) => update("type", event.target.value)}
          >
            <option value="">All Notifications</option>
            <option value="new_listing">New Parts Only</option>
            <option value="price_drop">Price Drops</option>
            <option value="listing_updated">Modified Parts Only</option>
          </select>
        </label>
        <label>
          Saved Search
          <select
            value={watchId}
            onChange={(event) => update("watchId", event.target.value)}
          >
            <option value="">All Saved Searches</option>
            {watchItems.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        {((typeFilter || watchId) || (data && data.items.length === 0)) && (
          <button
            type="button"
            className="buttonLink quiet"
            onClick={() => {
              setParams(new URLSearchParams());
            }}
          >
            Clear filters
          </button>
        )}
      </section>

      {error
        ? (
          <section className="state">
            <h2>Could not load notifications.</h2>
            <p role="alert">{error}</p>
            <button type="button" onClick={load}>Retry</button>
          </section>
        )
        : !data
        ? <section className="skeleton">Loading notifications…</section>
        : !data.items.length
        ? (
          <section className="empty">
            <h2>
              {all ? "No notifications recorded" : "You’re all caught up"}
            </h2>
            <p>
              {all
                ? "Parts and changes will appear here after a saved search runs."
                : "No unread notifications right now."}
            </p>
          </section>
        )
        : (
          <section className="inboxList">
            {data.items.map((event) => {
              const listing = event.payload.listing;
              const isUpdated = event.eventType === "listing_updated";
              const changes = event.payload.changes ?? [];
              const priceChange = changes.find(
                (c) =>
                  c.field === "price_display" || c.field === "priceDisplay",
              );
              const priceDelta = priceChange
                ? parseFloat(
                  String(priceChange.newValue ?? "").replace(/[^0-9.-]/g, ""),
                ) -
                  parseFloat(
                    String(priceChange.oldValue ?? "").replace(/[^0-9.-]/g, ""),
                  )
                : 0;

              return (
                <article
                  className={`watch notification ${
                    isUpdated ? "notificationModified" : ""
                  } ${event.readAt ? "read" : "unread"}`}
                  key={event.id}
                >
                  <div className="watchTop">
                    <span
                      className={`badge ${
                        event.readAt ? "slate" : isUpdated ? "amber" : "blue"
                      }`}
                    >
                      {event.readAt ? "Read" : isUpdated ? "MODIFIED" : "NEW"}
                    </span>
                    <small className="muted">
                      {isUpdated ? "Updated" : "Found"}{" "}
                      {date(event.createdAt, timezone)}
                    </small>
                  </div>

                  <div className="notificationMediaRow">
                    {listing.imageUrl
                      ? (
                        <a
                          href={listing.photoUrl || listing.imageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="listingThumbLink"
                        >
                          <img
                            src={listing.imageUrl}
                            alt={listing.title}
                            className="listingThumb listingThumb--large"
                            width="96"
                            height="72"
                            loading="lazy"
                          />
                        </a>
                      )
                      : (
                        <div className="listingThumbPlaceholder listingThumbPlaceholder--large">
                          No Photo
                        </div>
                      )}

                    <div className="notificationBody">
                      <div className="notificationTitleRow">
                        <h2>{listing.title}</h2>
                        <span className="tnum pricePill">
                          {listing.price
                            ? (
                              <>
                                {listing.price}
                                {priceDelta &&
                                  priceDelta < 0 && (
                                  <span className="priceDelta">
                                    -${Math.abs(priceDelta)}
                                  </span>
                                )}
                              </>
                            )
                            : (
                              "—"
                            )}
                        </span>
                      </div>
                      <div className="scannablePills">
                        {listing.color && (
                          <span
                            className="colorBadge"
                            title={listing.paintCode
                              ? `Paint code: ${listing.paintCode}`
                              : listing.color}
                          >
                            <span
                              className="colorDot"
                              data-color={listing.color}
                            />
                            {listing.color}
                            {listing.paintCode && ` (${listing.paintCode})`}
                          </span>
                        )}
                        {listing.grade && (
                          <span className="statusMeta statusMeta--outline">
                            Grade {listing.grade}
                          </span>
                        )}
                        {listing.damageCode && (
                          <span className="statusMeta statusMeta--outline">
                            Damage {listing.damageCode}
                          </span>
                        )}
                        {listing.stockNumber && (
                          <span className="statusMeta statusMeta--outline">
                            Stock #{listing.stockNumber}
                          </span>
                        )}
                      </div>
                      {(listing.description || listing.price) && (
                        <p className="criteria">
                          {joined(
                            listing.price,
                            listing.description,
                          )}
                        </p>
                      )}

                      {isUpdated && changes.length > 0 && (
                        <div className="changeDiffBox">
                          <div className="changeDiffHeader">What Changed</div>
                          {changes.map((ch, idx) => (
                            <div key={idx} className="changeDiffRow">
                              <span className="changeDiffField">
                                {formatFieldLabel(ch.field)}:
                              </span>
                              <span className="changeDiffOld">
                                {ch.oldValue || "—"}
                              </span>
                              <span className="diffArrow">→</span>
                              <span className="changeDiffNew">
                                {ch.newValue || "—"}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {(listing.recyclerName || listing.location) && (
                        <p>
                          {listing.recyclerName && (
                            <strong>{listing.recyclerName}</strong>
                          )}
                          {listing.recyclerName && listing.location
                            ? " · "
                            : ""}
                          {listing.location}
                        </p>
                      )}
                      <p className="muted">
                        Saved search:{" "}
                        <Link
                          to={`/watches/${event.watchId}`}
                          className="accentLink"
                        >
                          {event.payload.watch.name}
                        </Link>
                      </p>
                    </div>
                  </div>

                  <div className="notificationFooter">
                    <div className="accentLinks">
                      {listing.photoUrl
                        ? (
                          <a
                            href={listing.photoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="accentLink"
                          >
                            Photos
                          </a>
                        )
                        : null}
                      {listing.photoUrl && listing.quoteUrl && (
                        <span className="separator">·</span>
                      )}
                      {listing.quoteUrl
                        ? (
                          <a
                            href={listing.quoteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="accentLink"
                          >
                            Request Quote
                          </a>
                        )
                        : null}
                    </div>

                    {!event.readAt && (
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy === event.id}
                        onClick={() => markOne(event.id)}
                      >
                        {busy === event.id ? "Marking read…" : "Mark read"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        )}
    </main>
  );
}
