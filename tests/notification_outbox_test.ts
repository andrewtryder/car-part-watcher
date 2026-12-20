import {
  assertEquals,
  assertExists,
  assertStringIncludes,
  assertThrows,
} from "jsr:@std/assert@1.0.19";
import {
  buildNotificationEventV1,
  LoggingNotifier,
  type NotificationEventV1,
  NotificationPayloadValidationError,
  type Notifier,
  parseNotificationEventV1,
  processNotificationOutbox,
} from "../src/services/notification_service.ts";
import {
  createListingUpdatedEvent,
  createNewListingEvent,
  isPriceDropEvent,
  listInboxNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../src/repositories/notification_repository.ts";
import { createSearchRun } from "../src/repositories/search_run_repository.ts";
import { getDatabase } from "../src/db/database.ts";
import type { NormalizedListing } from "../src/listing_normalizer.ts";

const sampleListing: NormalizedListing = {
  source: "car-part",
  sourceKey: "sample-key-1",
  identityMethod: "seller_stock_part",
  year: "2015",
  makeModel: "Honda Accord",
  part: "Alternator",
  description: "OEM tested alternator",
  grade: "A",
  stockNumber: "STK-100",
  priceDisplay: "$107",
  priceAmount: 107,
  recyclerName: "Metro Auto Salvage",
  recyclerLocation: "Queens, NY",
  imageUrl: "https://image.test/thumb.jpg",
  photoUrl: "https://image.test/part-detail",
  raw: {
    year: "2015",
    makeModel: "Honda Accord",
    part: "Alternator",
    stockNumber: "STK-100",
  },
};

Deno.test("canonical event builder constructs complete NotificationEventV1", () => {
  const watch = { id: "w-12345", name: "Accord Alternator Watch" };
  const listingId = "l-67890";

  const event = buildNotificationEventV1({
    watch,
    listing: { id: listingId, listing: sampleListing },
    scheduleSlot: "morning",
  });

  assertEquals(event.version, 1);
  assertEquals(event.eventType, "new_listing");
  assertExists(event.eventId);
  assertEquals(event.watch.id, "w-12345");
  assertEquals(event.watch.name, "Accord Alternator Watch");
  assertEquals(event.listing.id, "l-67890");
  assertEquals(event.listing.title, "2015 Honda Accord Alternator");
  assertEquals(event.listing.price, "$107");
  assertEquals(event.listing.location, "Queens, NY");
  assertEquals(event.listing.stockNumber, "STK-100");
  assertEquals(event.listing.listingUrl, "https://image.test/part-detail");
  assertEquals(event.listing.photoUrl, "https://image.test/part-detail");
  assertEquals(event.schedule.slot, "morning");
});

Deno.test("LoggingNotifier logs safe formatted fields without undefined", async () => {
  const event = buildNotificationEventV1({
    eventId: "evt-test-1",
    watch: { id: "watch-100", name: "Civic Headlight" },
    listing: { id: "list-200", listing: sampleListing },
    scheduleSlot: "afternoon",
  });

  const logs: string[] = [];
  const originalLog = console.log;
  console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));

  try {
    const notifier = new LoggingNotifier();
    await notifier.deliver(event);

    assertEquals(logs.length, 1);
    const output = logs[0];
    assertStringIncludes(output, "eventId=evt-test-1");
    assertStringIncludes(output, "watchId=watch-100");
    assertStringIncludes(output, 'watch="Civic Headlight"');
    assertStringIncludes(output, "listingId=list-200");
    assertStringIncludes(output, 'listing="2015 Honda Accord Alternator"');
    assertStringIncludes(output, "price=$107");
    assertStringIncludes(output, "slot=afternoon");

    // Must never contain undefined
    assertEquals(output.includes("undefined"), false);
  } finally {
    console.log = originalLog;
  }
});

Deno.test("runtime validation accepts valid V1 and rejects malformed payloads", () => {
  const valid = buildNotificationEventV1({
    watch: { id: "w-1", name: "Valid Watch" },
    listing: { id: "l-1", listing: sampleListing },
    scheduleSlot: "evening",
  });

  const parsed = parseNotificationEventV1(valid);
  assertEquals(parsed.version, 1);
  assertEquals(parsed.watch.id, "w-1");

  // Missing version
  assertThrows(
    () => parseNotificationEventV1({ ...valid, version: undefined }),
    NotificationPayloadValidationError,
  );

  // Unsupported version
  assertThrows(
    () => parseNotificationEventV1({ ...valid, version: 2 }),
    NotificationPayloadValidationError,
  );

  // Missing watch object
  assertThrows(
    () => parseNotificationEventV1({ ...valid, watch: undefined }),
    NotificationPayloadValidationError,
  );

  // Missing watch.id
  assertThrows(
    () => parseNotificationEventV1({ ...valid, watch: { name: "Foo" } }),
    NotificationPayloadValidationError,
  );

  // Missing listing object or listing.title
  assertThrows(
    () => parseNotificationEventV1({ ...valid, listing: { id: "l-1" } }),
    NotificationPayloadValidationError,
  );

  // Missing schedule.slot
  assertThrows(
    () => parseNotificationEventV1({ ...valid, schedule: {} }),
    NotificationPayloadValidationError,
  );
});

Deno.test("isPriceDropEvent detects price reductions across price fields", () => {
  assertEquals(
    isPriceDropEvent("listing_updated", {
      changes: [{ field: "priceDisplay", oldValue: "$150", newValue: "$120" }],
    }),
    true,
  );
  assertEquals(
    isPriceDropEvent("listing_updated", {
      changes: [{
        field: "price_display",
        oldValue: "$99.50",
        newValue: "$79",
      }],
    }),
    true,
  );
  assertEquals(
    isPriceDropEvent("listing_updated", {
      changes: [{ field: "price_amount", oldValue: "200", newValue: "175" }],
    }),
    true,
  );
  assertEquals(
    isPriceDropEvent("listing_updated", {
      changes: [{ field: "priceDisplay", oldValue: "$100", newValue: "$120" }],
    }),
    false,
  );
  assertEquals(
    isPriceDropEvent("listing_updated", {
      changes: [{ field: "priceDisplay", oldValue: "$100", newValue: "$100" }],
    }),
    false,
  );
  assertEquals(
    isPriceDropEvent("listing_updated", {
      changes: [{ field: "priceDisplay", oldValue: "Call", newValue: "$100" }],
    }),
    false,
  );
  assertEquals(
    isPriceDropEvent("new_listing", {
      changes: [{ field: "priceDisplay", oldValue: "$150", newValue: "$100" }],
    }),
    false,
  );
});

// Database-backed integration tests (active when env & net permissions are granted)
const hasEnv =
  (await Deno.permissions.query({ name: "env", variable: "DATABASE_URL" }))
    .state === "granted";
const databaseUrl = hasEnv ? Deno.env.get("DATABASE_URL") : undefined;

if (databaseUrl) {
  Deno.test("integration: inbox events remain visible without email deliveries", async () => {
    const sql = getDatabase();
    const watchA = crypto.randomUUID(),
      watchB = crypto.randomUUID(),
      watchC = crypto.randomUUID();
    const watches = [watchA, watchB, watchC];
    const runs: string[] = [], listings: string[] = [], events: string[] = [];
    let sequence = 0;
    const seed = async (
      watchId: string,
      eventType: "new_listing" | "listing_updated",
      delivery?: "pending" | "delivered" | "failed",
      read = false,
      changes?: Array<{ field: string; oldValue?: string; newValue?: string }>,
    ) => {
      const runId = crypto.randomUUID(),
        listingId = crypto.randomUUID(),
        eventId = crypto.randomUUID();
      runs.push(runId);
      listings.push(listingId);
      events.push(eventId);
      await sql`insert into listings (id,source,source_key,year,make_model,part,first_seen_at,last_seen_at) values (${listingId},'car-part',${`inbox-${sequence++}`},'2015','Honda Accord','Alternator',now(),now())`;
      await sql`insert into search_runs (id,watch_id,status,started_at,run_type) values (${runId},${watchId},'succeeded',now(),'manual')`;
      const input = {
        id: eventId,
        watchId,
        searchRunId: runId,
        listingId,
        payload: { version: 1, changes },
        createDelivery: Boolean(delivery),
      };
      if (eventType === "new_listing") await createNewListingEvent(sql, input);
      else await createListingUpdatedEvent(sql, input);
      if (delivery) {
        await sql`update notification_deliveries set status=${delivery} where event_id=${eventId}`;
      }
      if (read) await markNotificationRead(eventId);
      return eventId;
    };

    try {
      for (const watchId of watches) {
        await sql`insert into watches (id,name,year,make_model,part,sort) values (${watchId},${`Inbox ${watchId}`},'2015','Honda Accord','Alternator','price')`;
      }

      // More matching unread events than the page size, all without deliveries.
      for (let index = 0; index < 55; index++) {
        await seed(watchA, index === 0 ? "listing_updated" : "new_listing");
      }
      const watchBNew = await seed(watchB, "new_listing");
      const watchBUpdated = await seed(watchB, "listing_updated");

      const pending = await seed(watchC, "new_listing", "pending");
      const delivered = await seed(watchC, "new_listing", "delivered");
      const deliverylessUnread = await seed(watchC, "listing_updated");
      await seed(watchC, "new_listing", undefined, true);
      await seed(watchC, "listing_updated", "failed", true);

      const watchD = crypto.randomUUID();
      watches.push(watchD);
      await sql`insert into watches (id,name,year,make_model,part,sort) values (${watchD},${`Inbox ${watchD}`},'2015','Honda Accord','Alternator','price')`;
      const watchDNew = await seed(watchD, "new_listing");
      const watchDPriceDrop = await seed(
        watchD,
        "listing_updated",
        undefined,
        false,
        [{ field: "priceDisplay", oldValue: "$150", newValue: "$120" }],
      );
      const watchDPriceIncrease = await seed(
        watchD,
        "listing_updated",
        undefined,
        false,
        [{ field: "priceDisplay", oldValue: "$80", newValue: "$95" }],
      );

      const page = await listInboxNotifications({
        watchId: watchA,
        unread: true,
        limit: 20,
      });
      assertEquals(page.items.length, 20);
      assertEquals(page.totalCount, 55);
      assertEquals(page.unreadCount, 55);
      assertEquals(page.items.every((event) => !event.deliveryId), true);

      const nextPage = await listInboxNotifications({
        watchId: watchA,
        unread: true,
        limit: 20,
        offset: 20,
      });
      assertEquals(nextPage.items.length, 20);
      assertEquals(
        nextPage.items.some((event) =>
          page.items.some((first) => first.id === event.id)
        ),
        false,
      );

      const priceDrops = await listInboxNotifications({
        watchId: watchD,
        eventType: "price_drop",
        unread: true,
      });
      assertEquals(priceDrops.items.map((event) => event.id), [
        watchDPriceDrop,
      ]);
      assertEquals(priceDrops.unreadCount, 1);
      assertEquals(priceDrops.totalCount, 1);

      await markAllNotificationsRead(watchD, "listing_updated");
      assertEquals(
        (await listInboxNotifications({ watchId: watchD })).items.map((event) =>
          event.id
        ),
        [watchDNew],
      );
      assertEquals(
        (await listInboxNotifications({ watchId: watchD, unread: false }))
          .items.length,
        3,
      );
      assertEquals(
        (await listInboxNotifications({
          watchId: watchD,
          eventType: "listing_updated",
          unread: false,
        })).items.map((event) => event.id).sort(),
        [watchDPriceDrop, watchDPriceIncrease].sort(),
      );

      const watchBItems = await listInboxNotifications({
        watchId: watchB,
        unread: true,
      });
      assertEquals(
        watchBItems.items.map((event) => event.id).sort(),
        [
          watchBNew,
          watchBUpdated,
        ].sort(),
      );
      assertEquals(watchBItems.unreadCount, 2);
      assertEquals(watchBItems.items.every((event) => !event.deliveryId), true);

      const updated = await listInboxNotifications({
        watchId: watchB,
        eventType: "listing_updated",
        unread: true,
      });
      assertEquals(updated.items.map((event) => event.id), [watchBUpdated]);
      assertEquals(updated.unreadCount, 1);

      const mixedUnread = await listInboxNotifications({ watchId: watchC });
      assertEquals(
        mixedUnread.items.map((event) => event.id).sort(),
        [
          pending,
          delivered,
          deliverylessUnread,
        ].sort(),
      );
      assertEquals(mixedUnread.unreadCount, 3);
      assertEquals(
        mixedUnread.items.find((event) => event.id === deliverylessUnread)
          ?.status,
        undefined,
      );
      const mixedAll = await listInboxNotifications({
        watchId: watchC,
        unread: false,
      });
      assertEquals(mixedAll.items.length, 5);
      assertEquals(mixedAll.unreadCount, 3);

      await markNotificationRead(deliverylessUnread);
      assertEquals(
        (await listInboxNotifications({ watchId: watchC })).items.some((
          event,
        ) => event.id === deliverylessUnread),
        false,
      );
      assertEquals(
        (await listInboxNotifications({ watchId: watchC, unread: false })).items
          .some((event) => event.id === deliverylessUnread),
        true,
      );
      const deliveries =
        await sql`select id from notification_deliveries where event_id=${deliverylessUnread}`;
      assertEquals(deliveries.length, 0);
      await markAllNotificationsRead(watchB);
      assertEquals(
        (await listInboxNotifications({ watchId: watchB })).items.length,
        0,
      );
      assertEquals(
        (await listInboxNotifications({ watchId: watchB, unread: false })).items
          .length,
        2,
      );
    } finally {
      await sql`delete from notification_events where id in ${sql(events)}`;
      await sql`delete from search_runs where id in ${sql(runs)}`;
      await sql`delete from watches where id in ${sql(watches)}`;
      await sql`delete from listings where id in ${sql(listings)}`;
    }
  });

  Deno.test("integration: price-drop filtering handles legacy string payloads and pagination is deterministic", async () => {
    const sql = getDatabase();
    const watchId = crypto.randomUUID();
    const paginationWatchId = crypto.randomUUID();
    const runs: string[] = [], listings: string[] = [], events: string[] = [];
    let sequence = 0;
    const seedFixture = async (eventWatchId: string) => {
      const runId = crypto.randomUUID();
      const listingId = crypto.randomUUID();
      runs.push(runId);
      listings.push(listingId);
      await sql`insert into listings (id,source,source_key,year,make_model,part,first_seen_at,last_seen_at) values (${listingId},'car-part',${`price-${sequence++}`},'2015','Honda Accord','Alternator',now(),now())`;
      await sql`insert into search_runs (id,watch_id,status,started_at,run_type) values (${runId},${eventWatchId},'succeeded',now(),'manual')`;
      return { runId, listingId };
    };

    try {
      for (const id of [watchId, paginationWatchId]) {
        await sql`insert into watches (id,name,year,make_model,part,sort) values (${id},${`Price ${id}`},'2015','Honda Accord','Alternator','price')`;
      }

      const objectDropFixture = await seedFixture(watchId);
      const objectDropId = crypto.randomUUID();
      events.push(objectDropId);
      await createListingUpdatedEvent(sql, {
        id: objectDropId,
        watchId,
        searchRunId: objectDropFixture.runId,
        listingId: objectDropFixture.listingId,
        payload: {
          version: 1,
          changes: [{
            field: "priceDisplay",
            oldValue: "$698",
            newValue: "$674",
          }],
        },
        createDelivery: false,
      });

      // Legacy production rows stored double-encoded JSONB string payloads.
      const legacyDropFixture = await seedFixture(watchId);
      const legacyDropId = crypto.randomUUID();
      events.push(legacyDropId);
      const legacyPayload = {
        version: 1,
        changes: [{
          field: "priceDisplay",
          oldValue: "$698",
          newValue: "$674",
        }],
      };
      await sql`insert into notification_events (id,watch_id,search_run_id,event_type,listing_id,payload) values (${legacyDropId},${watchId},${legacyDropFixture.runId},'listing_updated',${legacyDropFixture.listingId},to_jsonb(${
        JSON.stringify(legacyPayload)
      }::text))`;
      await sql`insert into notification_inbox_state (event_id) values (${legacyDropId})`;

      const nonDropFixture = await seedFixture(watchId);
      const nonDropId = crypto.randomUUID();
      events.push(nonDropId);
      await createListingUpdatedEvent(sql, {
        id: nonDropId,
        watchId,
        searchRunId: nonDropFixture.runId,
        listingId: nonDropFixture.listingId,
        payload: {
          version: 1,
          changes: [{
            field: "priceDisplay",
            oldValue: "$674",
            newValue: "$698",
          }],
        },
        createDelivery: false,
      });

      const storedTypes =
        await sql`select id, jsonb_typeof(payload) as payload_type from notification_events where id in ${
          sql(events.filter((id) => id !== legacyDropId))
        }`;
      assertEquals(
        storedTypes.every((row) => row.payload_type === "object"),
        true,
      );
      const legacyType =
        await sql`select jsonb_typeof(payload) as payload_type from notification_events where id=${legacyDropId}`;
      assertEquals(legacyType[0].payload_type, "string");

      const priceDrops = await listInboxNotifications({
        watchId,
        eventType: "price_drop",
        unread: true,
      });
      assertEquals(
        priceDrops.items.map((event) => event.id).sort(),
        [
          objectDropId,
          legacyDropId,
        ].sort(),
      );
      assertEquals(priceDrops.totalCount, 2);
      assertEquals(priceDrops.unreadCount, 2);

      const paginationEvents: string[] = [];
      for (let index = 0; index < 7; index++) {
        const fixture = await seedFixture(paginationWatchId);
        const eventId = crypto.randomUUID();
        paginationEvents.push(eventId);
        events.push(eventId);
        await createNewListingEvent(sql, {
          id: eventId,
          watchId: paginationWatchId,
          searchRunId: fixture.runId,
          listingId: fixture.listingId,
          payload: { version: 1 },
          createDelivery: false,
        });
      }
      await sql`update notification_events set created_at='2026-12-17T13:01:00Z' where id in ${
        sql(paginationEvents)
      }`;

      const paged: string[] = [];
      for (const offset of [0, 3, 6]) {
        const result = await listInboxNotifications({
          watchId: paginationWatchId,
          unread: true,
          limit: 3,
          offset,
        });
        const ids = result.items.map((event) => event.id);
        assertEquals(ids, [...ids].sort().reverse());
        paged.push(...ids);
      }
      assertEquals(paged.length, paginationEvents.length);
      assertEquals(new Set(paged).size, paginationEvents.length);
      assertEquals([...paged].sort(), [...paginationEvents].sort());
    } finally {
      await sql`delete from notification_events where id in ${sql(events)}`;
      await sql`delete from search_runs where id in ${sql(runs)}`;
      await sql`delete from watches where id in ${
        sql([watchId, paginationWatchId])
      }`;
      await sql`delete from listings where id in ${sql(listings)}`;
    }
  });

  Deno.test("integration: invalid payload fails validation and is NOT delivered", async () => {
    const sql = getDatabase();
    const watchId = crypto.randomUUID();
    const searchRunId = crypto.randomUUID();
    const listingId = crypto.randomUUID();
    const eventId = crypto.randomUUID();

    try {
      // Create temporary watch & run records to satisfy FK
      await sql`insert into watches (id,name,year,make_model,part,sort) values (${watchId},'Test Watch','2015','Honda Accord','Alternator','price')`;
      await sql`insert into listings (id,source,source_key,year,make_model,part,first_seen_at,last_seen_at) values (${listingId},'car-part',${listingId},'2015','Honda Accord','Alternator',now(),now())`;
      await sql`insert into search_runs (id,watch_id,status,started_at,run_type) values (${searchRunId},${watchId},'succeeded',now(),'manual')`;

      // Insert malformed payload (missing version, watch, schedule)
      const malformedPayload = { legacy: true, missingContract: "yes" };
      await createNewListingEvent(sql, {
        id: eventId,
        watchId,
        searchRunId,
        listingId,
        payload: malformedPayload,
      });

      let notifierCalled = false;
      const testNotifier: Notifier = {
        deliver: (_event: NotificationEventV1) => {
          notifierCalled = true;
          return Promise.resolve();
        },
      };

      const result = await processNotificationOutbox(testNotifier);
      assertEquals(notifierCalled, false);
      assertEquals(result.failed, 1);

      // Verify the event in DB is marked 'failed' with NOTIFICATION_PAYLOAD_INVALID
      const rows =
        await sql`select status, last_error_code, processed_at from notification_deliveries where event_id=${eventId}`;
      assertEquals(rows.length, 1);
      assertEquals(rows[0].status, "failed");
      assertEquals(rows[0].last_error_code, "NOTIFICATION_PAYLOAD_INVALID");
      assertEquals(rows[0].processed_at, null);
    } finally {
      await sql`delete from notification_events where id=${eventId}`;
      await sql`delete from search_runs where id=${searchRunId}`;
      await sql`delete from watches where id=${watchId}`;
      await sql`delete from listings where id=${listingId}`;
    }
  });

  Deno.test("integration: notifier failure is non-fatal and leaves event retryable", async () => {
    const sql = getDatabase();
    const watchId = crypto.randomUUID();
    const searchRunId = crypto.randomUUID();
    const listingId = crypto.randomUUID();
    const eventId = crypto.randomUUID();

    try {
      await sql`insert into watches (id,name,year,make_model,part,sort) values (${watchId},'Test Watch','2015','Honda Accord','Alternator','price')`;
      await sql`insert into listings (id,source,source_key,year,make_model,part,first_seen_at,last_seen_at) values (${listingId},'car-part',${listingId},'2015','Honda Accord','Alternator',now(),now())`;
      await sql`insert into search_runs (id,watch_id,status,started_at,run_type) values (${searchRunId},${watchId},'succeeded',now(),'manual')`;

      const validEvent = buildNotificationEventV1({
        eventId,
        watch: { id: watchId, name: "Test Watch" },
        listing: { id: listingId, listing: sampleListing },
        scheduleSlot: "morning",
      });

      await createNewListingEvent(sql, {
        id: eventId,
        watchId,
        searchRunId,
        listingId,
        payload: validEvent,
      });

      const failingNotifier: Notifier = {
        deliver: (_event: NotificationEventV1) => {
          throw new Error("Simulated network timeout");
        },
      };

      const result = await processNotificationOutbox(failingNotifier);
      assertEquals(result.failed, 1);
      assertEquals(result.delivered, 0);

      // Verify event is retryable ('pending', attempts = 1, NOTIFIER_FAILED)
      const rows =
        await sql`select status, attempts, last_error_code, processed_at from notification_deliveries where event_id=${eventId}`;
      assertEquals(rows.length, 1);
      assertEquals(rows[0].status, "pending");
      assertEquals(rows[0].attempts, 1);
      assertEquals(rows[0].last_error_code, "NOTIFIER_FAILED");
      assertEquals(rows[0].processed_at, null);
    } finally {
      await sql`delete from notification_events where id=${eventId}`;
      await sql`delete from search_runs where id=${searchRunId}`;
      await sql`delete from watches where id=${watchId}`;
      await sql`delete from listings where id=${listingId}`;
    }
  });

  Deno.test("integration: duplicate event insertion is safely deduplicated by database", async () => {
    const sql = getDatabase();
    const watchId = crypto.randomUUID();
    const searchRunId = crypto.randomUUID();
    const listingId = crypto.randomUUID();

    try {
      await sql`insert into watches (id,name,year,make_model,part,sort) values (${watchId},'Test Watch','2015','Honda Accord','Alternator','price')`;
      await sql`insert into listings (id,source,source_key,year,make_model,part,first_seen_at,last_seen_at) values (${listingId},'car-part',${listingId},'2015','Honda Accord','Alternator',now(),now())`;
      await sql`insert into search_runs (id,watch_id,status,started_at,run_type) values (${searchRunId},${watchId},'succeeded',now(),'manual')`;

      const event = buildNotificationEventV1({
        watch: { id: watchId, name: "Test Watch" },
        listing: { id: listingId, listing: sampleListing },
        scheduleSlot: "morning",
      });

      // Insert once
      await createNewListingEvent(sql, {
        id: event.eventId,
        watchId,
        searchRunId,
        listingId,
        payload: event,
      });

      // Insert second time with same (searchRunId, listingId, 'new_listing')
      const duplicateId = crypto.randomUUID();
      await createNewListingEvent(sql, {
        id: duplicateId,
        watchId,
        searchRunId,
        listingId,
        payload: event,
      });

      const rows =
        await sql`select id from notification_events where search_run_id=${searchRunId} and listing_id=${listingId}`;
      assertEquals(rows.length, 1);
      assertEquals(rows[0].id, event.eventId);
    } finally {
      await sql`delete from notification_events where search_run_id=${searchRunId}`;
      await sql`delete from search_runs where id=${searchRunId}`;
      await sql`delete from watches where id=${watchId}`;
      await sql`delete from listings where id=${listingId}`;
    }
  });

  Deno.test("integration: duplicate schedule slot execution is idempotent", async () => {
    const sql = getDatabase();
    const watchId = crypto.randomUUID();
    const scheduledKey = `watch:${watchId}:2026-09-13:morning`;

    try {
      await sql`insert into watches (id,name,year,make_model,part,sort) values (${watchId},'Scheduled Watch','2015','Honda Accord','Alternator','price')`;

      const firstRun = await createSearchRun(watchId, {
        runType: "scheduled",
        scheduledKey,
      });
      assertExists(firstRun);
      assertEquals(firstRun.status, "running");

      // Second attempt with exact same scheduledKey should return undefined (no duplicate run)
      const secondRun = await createSearchRun(watchId, {
        runType: "scheduled",
        scheduledKey,
      });
      assertEquals(secondRun, undefined);

      const rows =
        await sql`select id from search_runs where scheduled_key=${scheduledKey}`;
      assertEquals(rows.length, 1);
    } finally {
      await sql`delete from search_runs where scheduled_key=${scheduledKey}`;
      await sql`delete from watches where id=${watchId}`;
    }
  });
}
