import { getDatabase } from "../db/database.ts";
import type { Sql } from "./listing_repository.ts";

export interface NotificationEvent {
  id: string;
  watchId: string;
  searchRunId: string;
  listingId?: string;
  eventType: "new_listing" | "listing_updated";
  payload: unknown;
  readAt?: string;
  deliveryId?: string;
  status?: "pending" | "processing" | "delivered" | "failed";
  attempts?: number;
  availableAt?: string;
  processedAt?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  createdAt: string;
}
export interface NotificationDelivery extends NotificationEvent {
  deliveryId: string;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  availableAt: string;
  processedAt?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}

const PRICE_CHANGE_FIELDS = new Set([
  "priceDisplay",
  "price_display",
  "priceAmount",
  "price_amount",
]);

function parseNumericPrice(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/[^0-9.-]/g, "");
  if (!cleaned || !/[0-9]/.test(cleaned)) return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

/** Returns true when a notification event represents a price reduction. */
export function isPriceDropEvent(
  eventType: string,
  payload: unknown,
): boolean {
  if (eventType !== "listing_updated") return false;
  if (!payload || typeof payload !== "object") return false;
  const changes = (payload as { changes?: unknown }).changes;
  if (!Array.isArray(changes)) return false;
  return changes.some((ch) => {
    if (!ch || typeof ch !== "object") return false;
    const record = ch as {
      field?: unknown;
      oldValue?: unknown;
      newValue?: unknown;
    };
    if (
      typeof record.field !== "string" || !PRICE_CHANGE_FIELDS.has(record.field)
    ) {
      return false;
    }
    const oldPrice = parseNumericPrice(record.oldValue);
    const newPrice = parseNumericPrice(record.newValue);
    return oldPrice !== undefined && newPrice !== undefined &&
      newPrice < oldPrice;
  });
}

// Legacy rows stored double-encoded JSONB strings; normalize before reading
// `->'changes'` so both object and string payloads are matched.
const NORMALIZED_PAYLOAD_SQL = `(case
  when jsonb_typeof(e.payload) = 'object' then e.payload
  when jsonb_typeof(e.payload) = 'string' and pg_input_is_valid(e.payload #>> '{}', 'jsonb')
    then (e.payload #>> '{}')::jsonb
  else '{}'::jsonb
end)`;

const PRICE_DROP_SQL_PREDICATE = `(e.event_type = 'listing_updated' and exists (
  select 1
  from jsonb_array_elements(
    case when jsonb_typeof(${NORMALIZED_PAYLOAD_SQL}->'changes') = 'array' then ${NORMALIZED_PAYLOAD_SQL}->'changes' else '[]'::jsonb end
  ) as ch
  where ch->>'field' in ('priceDisplay', 'price_display', 'priceAmount', 'price_amount')
    and ch->>'oldValue' ~ '[0-9]'
    and ch->>'newValue' ~ '[0-9]'
    and nullif(regexp_replace(ch->>'newValue', '[^0-9.-]', '', 'g'), '')::numeric
      < nullif(regexp_replace(ch->>'oldValue', '[^0-9.-]', '', 'g'), '')::numeric
))`;

const parse = (value: unknown) =>
  typeof value === "string" ? JSON.parse(value) : value;
const map = (row: Record<string, unknown>): NotificationEvent => ({
  id: row.id as string,
  watchId: row.watch_id as string,
  searchRunId: row.search_run_id as string,
  listingId: row.listing_id as string | undefined,
  eventType: row.event_type as NotificationDelivery["eventType"],
  payload: parse(row.payload),
  readAt: (row.read_at as Date | undefined)?.toISOString(),
  createdAt: (row.created_at as Date).toISOString(),
  deliveryId: (row.delivery_id as string | null | undefined) ?? undefined,
  status: (row.status as NotificationDelivery["status"] | null | undefined) ??
    undefined,
  attempts: (row.attempts as number | null | undefined) ?? undefined,
  availableAt: (row.available_at as Date | undefined)?.toISOString(),
  processedAt: (row.processed_at as Date | undefined)?.toISOString(),
  lastErrorCode: (row.last_error_code as string | null | undefined) ??
    undefined,
  lastErrorMessage: (row.last_error_message as string | null | undefined) ??
    undefined,
});
async function createEvent(
  sql: Sql,
  input: {
    id?: string;
    watchId: string;
    searchRunId: string;
    listingId: string;
    payload: unknown;
    eventType: "new_listing" | "listing_updated";
    createDelivery?: boolean;
  },
) {
  const id = input.id ?? crypto.randomUUID();
  const rows =
    await sql`insert into notification_events (id,watch_id,search_run_id,event_type,listing_id,payload) values (${id},${input.watchId},${input.searchRunId},${input.eventType},${input.listingId},${
      sql.json(JSON.parse(JSON.stringify(input.payload)))
    }) on conflict (search_run_id,listing_id,event_type) do nothing returning id`;
  if (rows.length) {
    await sql`insert into notification_inbox_state (event_id) values (${id})`;
    if (input.createDelivery ?? true) {
      await sql`insert into notification_deliveries (id,event_id,channel) values (${crypto.randomUUID()},${id},'email')`;
    }
  }
}
export const createNewListingEvent = (
  sql: Sql,
  input: Omit<Parameters<typeof createEvent>[1], "eventType">,
) => createEvent(sql, { ...input, eventType: "new_listing" });
export const createListingUpdatedEvent = (
  sql: Sql,
  input: Omit<Parameters<typeof createEvent>[1], "eventType">,
) => createEvent(sql, { ...input, eventType: "listing_updated" });
const deliveryRowsFor = (where: string) =>
  `select e.*, i.read_at, d.id as delivery_id, d.status, d.attempts, d.available_at, d.processed_at, d.last_error_code, d.last_error_message from notification_deliveries d join notification_events e on e.id=d.event_id left join notification_inbox_state i on i.event_id=e.id ${where}`;
export async function claimNotificationEvents(
  limit = 20,
): Promise<NotificationDelivery[]> {
  return await getDatabase().begin(async (sql) => {
    const rows = await sql.unsafe(
      `${
        deliveryRowsFor(
          "where d.status='pending' and d.available_at <= now() order by d.created_at for update of d skip locked limit " +
            Math.max(1, Math.min(limit, 100)),
        )
      }`,
    );
    for (const row of rows) {
      await sql`update notification_deliveries set status='processing',attempts=attempts+1,updated_at=now() where id=${row.delivery_id}`;
    }
    return rows.map((row) => ({
      ...map(row as Record<string, unknown>),
      deliveryId: row.delivery_id as string,
      status: "processing" as const,
      attempts: (row.attempts as number) + 1,
      availableAt: (row.available_at as Date).toISOString(),
    }));
  });
}
export const markDelivered = (id: string) =>
  getDatabase()`update notification_deliveries set status='delivered',processed_at=now(),updated_at=now() where id=${id}`;
export async function markFailed(
  id: string,
  attempts: number,
  code: string,
  message: string,
  options?: { terminal?: boolean },
) {
  const terminal = options?.terminal ?? attempts >= 3;
  const minutes = Math.min(60, 5 * 2 ** Math.max(0, attempts - 1));
  await getDatabase()`update notification_deliveries set status=${
    terminal ? "failed" : "pending"
  },available_at=now() + (${minutes} * interval '1 minute'),last_error_code=${code},last_error_message=${
    message.slice(0, 500)
  },updated_at=now() where id=${id}`;
}
export async function listInboxNotifications(
  options: {
    unread?: boolean;
    watchId?: string;
    limit?: number;
    offset?: number;
    eventType?: string;
  } = {},
) {
  const watchId = options.watchId ?? null,
    type = options.eventType ?? null,
    isPriceDrop = type === "price_drop",
    exactEventType = isPriceDrop ? null : type,
    limit = Math.min(Math.max(options.limit ?? 50, 1), 100),
    offset = Math.max(options.offset ?? 0, 0),
    sql = getDatabase();
  const unread = options.unread ?? true;
  const typeClause = isPriceDrop
    ? sql.unsafe(PRICE_DROP_SQL_PREDICATE)
    : sql`(${exactEventType}::text is null or e.event_type=${exactEventType})`;
  const rows =
    await sql`select e.*, i.read_at, d.id as delivery_id, d.status, d.attempts, d.available_at, d.processed_at, d.last_error_code, d.last_error_message from notification_events e join notification_inbox_state i on i.event_id=e.id left join notification_deliveries d on d.event_id=e.id where (${unread}=false or i.read_at is null) and ${typeClause} and (${watchId}::uuid is null or e.watch_id=${watchId}::uuid) order by e.created_at desc, e.id desc limit ${limit} offset ${offset}`;
  const totalCountRows =
    await sql`select count(*)::int as count from notification_events e join notification_inbox_state i on i.event_id=e.id where (${unread}=false or i.read_at is null) and ${typeClause} and (${watchId}::uuid is null or e.watch_id=${watchId}::uuid)`;
  const countRows =
    await sql`select count(*)::int as count from notification_events e join notification_inbox_state i on i.event_id=e.id where i.read_at is null and ${typeClause} and (${watchId}::uuid is null or e.watch_id=${watchId}::uuid)`;
  const newListingCountRows =
    await sql`select count(*)::int as count from notification_events e join notification_inbox_state i on i.event_id=e.id where i.read_at is null and e.event_type='new_listing' and (${watchId}::uuid is null or e.watch_id=${watchId}::uuid)`;
  const modifiedCountRows =
    await sql`select count(*)::int as count from notification_events e join notification_inbox_state i on i.event_id=e.id where i.read_at is null and e.event_type='listing_updated' and (${watchId}::uuid is null or e.watch_id=${watchId}::uuid)`;
  return {
    items: rows.map((row) => map(row as Record<string, unknown>)),
    totalCount: totalCountRows[0]?.count as number ?? 0,
    unreadCount: countRows[0]?.count as number ?? 0,
    newListingUnreadCount: newListingCountRows[0]?.count as number ?? 0,
    modifiedUnreadCount: modifiedCountRows[0]?.count as number ?? 0,
  };
}
export const markNotificationRead = (id: string) =>
  getDatabase()`update notification_inbox_state set read_at=coalesce(read_at,now()) where event_id=${id}`;
export const markAllNotificationsRead = (
  watchId?: string,
  eventType?: string,
) => {
  const sql = getDatabase();
  const isPriceDrop = eventType === "price_drop";
  const exactEventType = isPriceDrop ? null : (eventType ?? null);
  const typeClause = isPriceDrop
    ? sql.unsafe(PRICE_DROP_SQL_PREDICATE)
    : sql`(${exactEventType}::text is null or e.event_type=${exactEventType})`;
  return sql`update notification_inbox_state i set read_at=coalesce(i.read_at,now()) from notification_events e where e.id=i.event_id and i.read_at is null and (${
    watchId ?? null
  }::uuid is null or e.watch_id=${watchId ?? null}::uuid) and ${typeClause}`;
};
export async function notificationCounts() {
  const rows =
    await getDatabase()`select status,count(*)::int as count from notification_deliveries group by status`;
  return Object.fromEntries(
    rows.map((row) => [row.status as string, row.count as number]),
  );
}
export const retryNotificationEvent = (id: string) =>
  getDatabase()`update notification_deliveries set status='pending',available_at=now(),last_error_code=null,last_error_message=null,updated_at=now() where event_id=${id} and status='failed'`;
