import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  type Catalog,
  catalog,
  dashboard,
  deleteWatch,
  resolveWatch,
  saveWatch,
  type Watch,
  watch,
  type WatchDraft,
  watches,
} from "./api.ts";
import { useRunWatch } from "./hooks/useRunWatch.ts";
import { SearchSelect } from "./components/watches/SearchSelect.tsx";
import { formatDate } from "./utils/format.ts";
import {
  failureMessage,
  WatchHealthBadge,
} from "./components/WatchHealthBadge.tsx";
import { ConfirmDialog } from "./components/ConfirmDialog.tsx";

const frequencies: Record<number, string> = {
  0: "Not scheduled",
  1: "Once daily",
  2: "Twice daily",
  3: "Three times daily",
};

const emptyDraft: WatchDraft = {
  name: "",
  enabled: true,
  year: "",
  makeModel: "",
  part: "",
  location: "",
  sort: "",
  postalCode: "",
  scheduleEnabled: false,
  runFrequency: 1,
  notifyOnInitialRun: false,
};

function payload(draft: WatchDraft): WatchDraft {
  return {
    ...draft,
    location: draft.location || undefined,
    postalCode: draft.postalCode || undefined,
    scheduleEnabled: draft.runFrequency > 0,
    runFrequency: draft.runFrequency || 1,
  };
}

function fromWatch(value: Watch): WatchDraft {
  const { health: _health, ...draft } = value;
  return { ...draft, refinementLabel: value.refinement?.label };
}

interface WatchRunSummary {
  startedAt?: string;
  listingCount?: number;
  newListingCount?: number;
}

export function WatchList() {
  const navigate = useNavigate();
  const [items, setItems] = useState<Watch[]>();
  const [runSummaries, setRunSummaries] = useState<
    Record<string, WatchRunSummary>
  >({});
  const [message, setMessage] = useState<string>();
  const [deleteConfirm, setDeleteConfirm] = useState<
    {
      id: string;
      name: string;
    } | null
  >(null);

  const load = useCallback(async () => {
    try {
      const [loaded, board] = await Promise.all([watches(), dashboard()]);
      setItems(loaded);
      setRunSummaries(
        Object.fromEntries(
          board.watches.map((item) => [
            item.id,
            {
              startedAt: item.lastRun?.startedAt,
              listingCount: item.lastRun?.listingCount,
              newListingCount: item.lastRun?.newListingCount,
            },
          ]),
        ),
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not load saved searches",
      );
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const update = async (item: Watch, changes: Partial<WatchDraft>) => {
    try {
      await saveWatch({ ...fromWatch(item), ...changes }, item.id);
      await load();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save saved search",
      );
    }
  };

  const remove = (item: Watch) => {
    setDeleteConfirm({ id: item.id, name: item.name });
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirm) return;
    try {
      await deleteWatch(deleteConfirm.id);
      await load();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not delete saved search",
      );
    } finally {
      setDeleteConfirm(null);
    }
  };

  const { execute: executeWatch, runningWatchId: running } = useRunWatch({
    refresh: load,
    onMessage: setMessage,
    messages: {
      start: (watchId) => {
        const item = items?.find((value) => value.id === watchId);
        return item ? `Running ${item.name}…` : "Running search…";
      },
      success: (result, watchId) => {
        const item = items?.find((value) => value.id === watchId);
        const name = item?.name ?? "Saved search";
        return (
          "skipped" in result
            ? `${name}: run skipped`
            : `${name}: ${result.listingCount} results · ${
              result.newListingCount ?? 0
            } new · ${result.changedCount ?? 0} changed`
        );
      },
    },
  });

  const execute = (item: Watch) => {
    void executeWatch(item.id);
  };

  return (
    <main>
      <header>
        <div className="headerTitleGroup">
          <p className="eyebrow">SAVED SEARCHES</p>
          <h1>Saved Searches</h1>
        </div>
        <div className="headerActions">
          <Link className="buttonLink" to="/watches/new">
            New saved search
          </Link>
        </div>
      </header>

      {message && <p className="notice">{message}</p>}

      {!items
        ? <p className="muted">Loading saved searches…</p>
        : items.length === 0
        ? (
          <section className="empty">
            <h2>No saved searches yet</h2>
            <p>Create one to begin tracking parts across recyclers.</p>
            <Link className="buttonLink" to="/watches/new">
              Create saved search
            </Link>
          </section>
        )
        : (
          <section className="watchGrid">
            {items.map((item) => {
              const summary = runSummaries[item.id];
              return (
                <article className="watch" key={item.id}>
                  <div className="watchTop">
                    <div>
                      <Link
                        className="cardTitleLink"
                        to={`/watches/${item.id}`}
                      >
                        {item.name}
                      </Link>
                      <p>
                        {[item.year, item.makeModel, item.part].filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <span className="statusMeta statusMeta--outline">
                      {item.enabled ? "Enabled" : "Disabled"}
                    </span>
                  </div>

                  <div className="badges">
                    <WatchHealthBadge health={item.health} />
                    <span className="statusMeta">
                      {item.scheduleEnabled
                        ? frequencies[item.runFrequency]
                        : "Not scheduled"}
                    </span>
                    {item.refinement?.label && (
                      <span className="statusMeta statusMeta--outline">
                        {item.refinement.label}
                      </span>
                    )}
                  </div>

                  {item.health?.status === "failing" && (
                    <p className="notice error" aria-live="polite">
                      {failureMessage(item.health) ?? "Scheduled search failed"}
                    </p>
                  )}

                  <dl>
                    <div>
                      <dt>Last run</dt>
                      <dd className="tnum">
                        {formatDate(summary?.startedAt, undefined, {
                          fallback: "—",
                        })}
                      </dd>
                    </div>
                    <div>
                      <dt>Active listings</dt>
                      <dd className="tnum">
                        {summary?.listingCount ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>New</dt>
                      <dd
                        className={`tnum ${
                          (summary?.newListingCount ?? 0) > 0
                            ? "newHighlight"
                            : ""
                        }`}
                      >
                        {summary?.newListingCount ?? "—"}
                      </dd>
                    </div>
                  </dl>

                  <div className="actions cardActions">
                    <Link
                      className="buttonLink quiet"
                      to={`/watches/${item.id}`}
                    >
                      Open
                    </Link>
                    <button
                      type="button"
                      disabled={running === item.id}
                      onClick={() => execute(item)}
                      className="buttonLink quiet"
                    >
                      {running === item.id ? "Running…" : "Run"}
                    </button>
                    <details className="overflowMenu">
                      <summary
                        className="overflowMenuTrigger"
                        aria-label="More actions"
                      >
                        ⋯
                      </summary>
                      <ul className="overflowMenuList">
                        <li>
                          <button
                            type="button"
                            className="overflowMenuItem"
                            onClick={() => navigate(`/watches/${item.id}/edit`)}
                          >
                            Edit
                          </button>
                        </li>
                        <li>
                          <button
                            type="button"
                            className="overflowMenuItem quiet"
                            onClick={() =>
                              update(item, { enabled: !item.enabled })}
                          >
                            {item.enabled ? "Disable" : "Enable"}
                          </button>
                        </li>
                        <li>
                          <button
                            type="button"
                            className="overflowMenuItem danger"
                            onClick={() => remove(item)}
                          >
                            Delete
                          </button>
                        </li>
                      </ul>
                    </details>
                  </div>
                </article>
              );
            })}
          </section>
        )}

      {deleteConfirm && (
        <ConfirmDialog
          open
          title={`Delete "${deleteConfirm.name}"`}
          description="This cannot be undone. The saved search and its run history will be removed."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={handleDeleteConfirm}
          onCancel={() => setDeleteConfirm(null)}
        />
      )}
    </main>
  );
}

export function WatchForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [options, setOptions] = useState<Catalog>();
  const [draft, setDraft] = useState<WatchDraft>(emptyDraft);
  const [loading, setLoading] = useState(Boolean(id));
  const [refinements, setRefinements] = useState<
    Array<{ label: string }> | undefined
  >(
    id ? [] : undefined,
  );
  const [error, setError] = useState<string>();
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    Promise.all([catalog(), id ? watch(id) : Promise.resolve(undefined)]).then(
      ([loaded, existing]) => {
        setOptions(loaded);
        if (existing) setDraft(fromWatch(existing));
      },
    ).catch((cause) =>
      setError(cause instanceof Error ? cause.message : "Could not load form")
    )
      .finally(() => setLoading(false));
  }, [id]);

  const set = (key: keyof WatchDraft, value: string | boolean | number) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const changedCriteria = (key: keyof WatchDraft, value: string) => {
    setDraft((current) => ({
      ...current,
      [key]: value,
      refinementLabel: undefined,
    }));
    setRefinements(undefined);
  };

  const validate = () => {
    if (
      !draft.name.trim() || !draft.year || !draft.makeModel || !draft.part ||
      !draft.sort
    ) return "Complete all required search fields.";
    if (draft.sort === "zip" && !draft.postalCode?.trim()) {
      return "Postal code is required when sorting by distance.";
    }
    return undefined;
  };

  const continueToRefinement = async () => {
    const validation = validate();
    if (validation) return setError(validation);
    setError(undefined);
    setResolving(true);
    try {
      const result = await resolveWatch(payload(draft));
      if (result.status === "ready") setRefinements([]);
      else setRefinements(result.choices ?? []);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not resolve refinements",
      );
    } finally {
      setResolving(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const validation = validate();
    if (validation) return setError(validation);
    if (refinements === undefined) return continueToRefinement();
    if (refinements?.length && !draft.refinementLabel) {
      return setError("Choose a refinement to continue.");
    }
    try {
      const saved = await saveWatch(payload(draft), id);
      navigate(`/watches/${saved.id}`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save saved search",
      );
    }
  };

  if (loading || !options) {
    return (
      <main className="formPage">
        <p className="muted">Loading saved search…</p>
      </main>
    );
  }

  return (
    <main className="formPage">
      <Link className="backLink" to={id ? `/watches/${id}` : "/watches"}>
        ← {id ? "Back to Saved Search" : "Back to Saved Searches"}
      </Link>
      <header>
        <div>
          <p className="eyebrow">{id ? "EDIT" : "NEW"} SAVED SEARCH</p>
          <h1>{id ? "Edit Saved Search" : "New Saved Search"}</h1>
        </div>
      </header>

      <form className="panel form" onSubmit={submit}>
        {error && <p className="notice error">{error}</p>}

        <div className="formSectionTitle">Search Criteria</div>

        <label>
          Watch Name
          <input
            value={draft.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="e.g. 2008 Honda Civic Alternator"
            required
          />
        </label>

        <div className="twoCol" style={{ marginTop: 0 }}>
          <SearchSelect
            id="year"
            label="Year"
            value={draft.year}
            options={options.years}
            onChange={(value) => changedCriteria("year", value)}
            required
          />
          <SearchSelect
            id="make-model"
            label="Make / Model"
            value={draft.makeModel}
            options={options.makeModels}
            onChange={(value) => changedCriteria("makeModel", value)}
            required
          />
          <SearchSelect
            id="part"
            label="Part"
            value={draft.part}
            options={options.parts}
            onChange={(value) => changedCriteria("part", value)}
            required
          />
          <SearchSelect
            id="location"
            label="Location"
            value={draft.location ?? ""}
            options={options.locations}
            onChange={(value) => changedCriteria("location", value)}
          />
        </div>

        <div className="twoCol" style={{ marginTop: 0 }}>
          <label>
            Sort
            <select
              value={draft.sort}
              onChange={(event) => changedCriteria("sort", event.target.value)}
              required
            >
              <option value="">Select sort order</option>
              {options.sorts.map((option) => (
                <option key={option.value} value={option.value || option.label}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {draft.sort === "zip" && (
            <label>
              Postal Code
              <input
                value={draft.postalCode ?? ""}
                onChange={(event) =>
                  changedCriteria("postalCode", event.target.value)}
                placeholder="ZIP / Postal code"
                required
              />
            </label>
          )}
        </div>

        <div className="formSectionTitle">Schedule &amp; Automation</div>

        <label>
          Schedule Frequency
          <select
            value={draft.scheduleEnabled ? draft.runFrequency : 0}
            onChange={(event) => {
              const value = Number(event.target.value);
              setDraft((current) => ({
                ...current,
                scheduleEnabled: value > 0,
                runFrequency: (value || 1) as 1 | 2 | 3,
              }));
            }}
          >
            {Object.entries(frequencies).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => set("enabled", event.target.checked)}
          />
          Enabled (active in background searches)
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={draft.notifyOnInitialRun}
            onChange={(event) =>
              set("notifyOnInitialRun", event.target.checked)}
          />
          Notify on the initial successful run
        </label>

        {refinements && refinements.length > 0 && (
          <fieldset>
            <legend>Refinement Required</legend>
            <p className="muted" style={{ margin: "0 0 8px" }}>
              Car-Part requires specifying this part sub-category:
            </p>
            {refinements.map((item) => (
              <label className="check" key={item.label}>
                <input
                  type="radio"
                  name="refinement"
                  checked={draft.refinementLabel === item.label}
                  onChange={() =>
                    set("refinementLabel", item.label)}
                />
                {item.label}
              </label>
            ))}
          </fieldset>
        )}

        <div className="actions" style={{ marginTop: 12 }}>
          {refinements === undefined
            ? (
              <button
                type="button"
                onClick={continueToRefinement}
                disabled={resolving}
              >
                {resolving ? "Checking Car-Part options…" : "Continue"}
              </button>
            )
            : <button type="submit">Save saved search</button>}
          <Link
            className="buttonLink quiet"
            to={id ? `/watches/${id}` : "/watches"}
          >
            Cancel
          </Link>
        </div>
      </form>
    </main>
  );
}
