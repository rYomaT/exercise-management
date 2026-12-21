import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日付の形式が正しくありません");
const timeOfDay = z
  .string()
  .regex(/^\d{2}:\d{2}$/, "時刻の形式が正しくありません");

const entrySchema = z.object({
  id: z.number(),
  scene: z.enum(["gym", "home"]),
  exercise: z.string(),
  weightKg: z.number().nullable(),
  sets: z.number().nullable(),
  reps: z.number().nullable(),
  condition: z.number().nullable(),
  status: z.enum(["planned", "done"]),
  localDate: z.string(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

// Measurement reminder interval in days; null turns that reminder off.
const measureReminderDays = z
  .number()
  .int()
  .refine(
    (value) => [1, 7, 14, 30, 90].includes(value),
    "計測リマインドの頻度が正しくありません",
  )
  .nullable();

const settingsSchema = z.object({
  reminderMode: z.enum(["none", "daily", "scene"]),
  reminderTime: z.string(),
  reminderTimeDaily: z.string(),
  reminderTimeGym: z.string(),
  reminderTimeHome: z.string(),
  // Optional profile age. Null means not provided: age is then not factored
  // into AI advice or anything else.
  ageYears: z.number().int().min(1).max(120).nullable(),
  weightReminderDays: measureReminderDays,
  heightReminderDays: measureReminderDays,
});

const DEFAULT_SETTINGS: z.infer<typeof settingsSchema> = {
  reminderMode: "daily",
  reminderTime: "20:00",
  reminderTimeDaily: "08:00",
  reminderTimeGym: "17:00",
  reminderTimeHome: "21:00",
  ageYears: null,
  weightReminderDays: 7,
  heightReminderDays: 30,
};

const okResponse = z.object({ ok: z.literal(true) });

// ---- Export / import payload (version 1) ----
// The exported file is { app, version, exportedAt, data }. Rows carry no
// database ids: identity for de-duplication is the full row content, so
// re-importing the same file adds nothing twice.
const isoTimestamp = z
  .string()
  .max(40)
  .refine((value) => !Number.isNaN(Date.parse(value)), "日時の形式が正しくありません");

const exportEntrySchema = z.object({
  scene: z.enum(["gym", "home"]),
  exercise: z.string().trim().min(1).max(200),
  weightKg: z.number().min(0).max(500).nullable(),
  sets: z.number().int().min(1).max(50).nullable(),
  reps: z.number().int().min(0).max(1000).nullable(),
  condition: z.number().int().min(1).max(5).nullable(),
  status: z.enum(["planned", "done"]),
  localDate,
  createdAt: isoTimestamp,
  completedAt: isoTimestamp.nullable(),
});

const exportConditionSchema = z.object({
  value: z.number().int().min(1).max(5),
  localDate,
  createdAt: isoTimestamp,
});

const exportDailyMarkSchema = z.object({
  localDate,
  item: z.enum(["posture", "breathing", "walking", "water", "sleep", "food"]),
  done: z.boolean(),
});

const exportBodyMeasureSchema = z.object({
  weightKg: z.number().min(20).max(300),
  heightCm: z.number().min(100).max(250).nullable(),
  localDate,
  createdAt: isoTimestamp,
});

const exportDataSchema = z.object({
  entries: z.array(exportEntrySchema).max(20000),
  conditions: z.array(exportConditionSchema).max(20000),
  dailyMarks: z.array(exportDailyMarkSchema).max(20000),
  bodyMeasures: z.array(exportBodyMeasureSchema).max(20000),
  settings: settingsSchema
    .extend({
      reminderTime: timeOfDay,
      reminderTimeDaily: timeOfDay,
      reminderTimeGym: timeOfDay,
      reminderTimeHome: timeOfDay,
      // Optional so exports from before these settings existed still import.
      ageYears: settingsSchema.shape.ageYears.optional(),
      weightReminderDays: measureReminderDays.optional(),
      heightReminderDays: measureReminderDays.optional(),
    })
    .nullable()
    .optional(),
});

type ExportData = z.infer<typeof exportDataSchema>;

const importCountsSchema = z.object({
  entries: z.number(),
  conditions: z.number(),
  dailyMarks: z.number(),
  bodyMeasures: z.number(),
});

function normalizeTimestamp(value: string | null): string | null {
  return value == null ? null : new Date(value).toISOString();
}

function entryKey(row: {
  scene: string;
  exercise: string;
  weightKg: number | null;
  sets: number | null;
  reps: number | null;
  condition: number | null;
  status: string;
  localDate: string;
  createdAt: string;
  completedAt: string | null;
}): string {
  return JSON.stringify([
    row.scene,
    row.exercise,
    row.weightKg,
    row.sets,
    row.reps,
    row.condition,
    row.status,
    row.localDate,
    normalizeTimestamp(row.createdAt),
    normalizeTimestamp(row.completedAt),
  ]);
}

function conditionKey(row: { value: number; localDate: string; createdAt: string }): string {
  return JSON.stringify([row.value, row.localDate, normalizeTimestamp(row.createdAt)]);
}

function bodyMeasureKey(row: {
  weightKg: number;
  heightCm: number | null;
  localDate: string;
  createdAt: string;
}): string {
  return JSON.stringify([
    row.weightKg,
    row.heightCm,
    row.localDate,
    normalizeTimestamp(row.createdAt),
  ]);
}

// Keeps rows whose identity is not already present, counting multiplicity so
// genuinely duplicated rows in the file still import the right number of times.
function pickNew<T>(rows: T[], existingKeys: string[], keyOf: (row: T) => string): T[] {
  const remaining = new Map<string, number>();
  for (const key of existingKeys) remaining.set(key, (remaining.get(key) ?? 0) + 1);
  const picked: T[] = [];
  for (const row of rows) {
    const key = keyOf(row);
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      remaining.set(key, count - 1);
    } else {
      picked.push(row);
    }
  }
  return picked;
}

function chunked<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
}

export const Actions = {
  getState: defineAction({
    description:
      "Returns all records for the app: workout entries (gym and home, one timeline), condition logs, daily awareness marks, body measures, and reminder settings.",
    request: z.object({}),
    response: z.object({
      entries: z.array(entrySchema),
      conditions: z.array(
        z.object({
          id: z.number(),
          value: z.number(),
          localDate: z.string(),
          createdAt: z.string(),
        }),
      ),
      dailyMarks: z.array(
        z.object({
          localDate: z.string(),
          item: z.enum(["posture", "breathing", "walking", "water", "sleep", "food"]),
          done: z.boolean(),
        }),
      ),
      bodyMeasures: z.array(
        z.object({
          id: z.number(),
          weightKg: z.number(),
          heightCm: z.number().nullable(),
          localDate: z.string(),
          createdAt: z.string(),
        }),
      ),
      settings: settingsSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [entries, conditions, dailyMarks, bodyMeasures, settingsRows] =
        await Promise.all([
          db.select().from(schema.entries).orderBy(desc(schema.entries.id)).limit(500),
          db
            .select()
            .from(schema.conditionLogs)
            .orderBy(desc(schema.conditionLogs.id))
            .limit(500),
          db
            .select()
            .from(schema.dailyMarks)
            .orderBy(desc(schema.dailyMarks.localDate))
            .limit(2000),
          db
            .select()
            .from(schema.bodyMeasures)
            .orderBy(desc(schema.bodyMeasures.id))
            .limit(200),
          db.select().from(schema.settings).where(eq(schema.settings.id, 1)),
        ]);
      const saved = settingsRows[0];
      return {
        entries: entries.map((row) => ({
          id: row.id,
          scene: row.scene,
          exercise: row.exercise,
          weightKg: row.weightKg,
          sets: row.sets,
          reps: row.reps,
          condition: row.condition,
          status: row.status,
          localDate: row.localDate,
          createdAt: row.createdAt.toISOString(),
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        })),
        conditions: conditions.map((row) => ({
          id: row.id,
          value: row.value,
          localDate: row.localDate,
          createdAt: row.createdAt.toISOString(),
        })),
        dailyMarks: dailyMarks.map((row) => ({
          localDate: row.localDate,
          item: row.item,
          done: row.done,
        })),
        bodyMeasures: bodyMeasures.map((row) => ({
          id: row.id,
          weightKg: row.weightKg,
          heightCm: row.heightCm,
          localDate: row.localDate,
          createdAt: row.createdAt.toISOString(),
        })),
        settings: saved
          ? {
              reminderMode: saved.reminderMode,
              reminderTime: saved.reminderTime,
              reminderTimeDaily: saved.reminderTimeDaily,
              reminderTimeGym: saved.reminderTimeGym,
              reminderTimeHome: saved.reminderTimeHome,
              ageYears: saved.ageYears,
              weightReminderDays: saved.weightReminderDays,
              heightReminderDays: saved.heightReminderDays,
            }
          : DEFAULT_SETTINGS,
      };
    },
  }),

  setCondition: defineAction({
    description:
      "Records the current condition (1 = rough, 5 = great). This is always the first step, before choosing an exercise.",
    request: z.object({
      value: z.number().int().min(1).max(5),
      localDate,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.conditionLogs)
        .values({ value: args.value, localDate: args.localDate })
        .returning();
      if (!inserted) throw new Error("コンディションを保存できませんでした");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  createEntry: defineAction({
    description:
      "Starts a workout record before exercising: scene (gym or home), exercise name, and weight for gym lifts. Sets and reps are added afterwards with completeEntry.",
    request: z.object({
      scene: z.enum(["gym", "home"]),
      exercise: z.string().trim().min(1, "種目を選んでください").max(60),
      weightKg: z.number().min(0).max(500).nullable(),
      condition: z.number().int().min(1).max(5).nullable(),
      localDate,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.entries)
        .values({
          scene: args.scene,
          exercise: args.exercise,
          weightKg: args.weightKg,
          condition: args.condition,
          status: "planned",
          localDate: args.localDate,
        })
        .returning();
      if (!inserted) throw new Error("記録を保存できませんでした");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  completeEntry: defineAction({
    description:
      "Finishes a planned workout record after exercising by adding sets and reps.",
    request: z.object({
      id: z.number().int().positive(),
      sets: z.number().int().min(1).max(50),
      reps: z.number().int().min(0).max(1000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.entries)
        .set({ sets: args.sets, reps: args.reps, status: "done", completedAt: new Date() })
        .where(eq(schema.entries.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateEntry: defineAction({
    description: "Corrects a workout record's exercise, weight, sets, or reps.",
    request: z.object({
      id: z.number().int().positive(),
      exercise: z.string().trim().min(1, "種目を入力してください").max(60),
      weightKg: z.number().min(0).max(500).nullable(),
      sets: z.number().int().min(1).max(50).nullable(),
      reps: z.number().int().min(0).max(1000).nullable(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.entries)
        .set({
          exercise: args.exercise,
          weightKg: args.weightKg,
          sets: args.sets,
          reps: args.reps,
          status: args.sets != null && args.reps != null ? "done" : "planned",
        })
        .where(eq(schema.entries.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteEntry: defineAction({
    description: "Deletes one workout record.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.entries).where(eq(schema.entries.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleDaily: defineAction({
    description:
      "Marks or unmarks one daily-awareness item (posture, breathing, walking, water, sleep, or food awareness) for a day.",
    request: z.object({
      localDate,
      item: z.enum(["posture", "breathing", "walking", "water", "sleep", "food"]),
      done: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.dailyMarks)
        .values({ localDate: args.localDate, item: args.item, done: args.done })
        .onConflictDoUpdate({
          target: [schema.dailyMarks.localDate, schema.dailyMarks.item],
          set: { done: args.done, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveBodyMeasure: defineAction({
    description: "Records body weight and, optionally, height.",
    request: z.object({
      weightKg: z.number().min(20).max(300),
      heightCm: z.number().min(100).max(250).nullable(),
      localDate,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.bodyMeasures)
        .values({
          weightKg: args.weightKg,
          heightCm: args.heightCm,
          localDate: args.localDate,
        })
        .returning();
      if (!inserted) throw new Error("体重を保存できませんでした");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  deleteBodyMeasure: defineAction({
    description: "Deletes one body weight / height record.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.bodyMeasures)
        .where(eq(schema.bodyMeasures.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateSettings: defineAction({
    description:
      "Saves settings: reminder mode (none, once a day, or per scene, each with its own time), optional profile age (null when not provided), and weight/height measurement reminder intervals in days (null = off).",
    request: settingsSchema.extend({
      reminderTime: timeOfDay,
      reminderTimeDaily: timeOfDay,
      reminderTimeGym: timeOfDay,
      reminderTimeHome: timeOfDay,
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.settings)
        .values({ id: 1, ...args })
        .onConflictDoUpdate({
          target: schema.settings.id,
          set: { ...args, updatedAt: new Date() },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  exportData: defineAction({
    description:
      "Returns every record (workouts, conditions, daily awareness marks, body measures, reminder settings) as one versioned JSON payload for backup or moving to another device.",
    request: z.object({}),
    response: z.object({
      app: z.literal("exercise-management"),
      version: z.literal(1),
      exportedAt: z.string(),
      data: exportDataSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [entries, conditions, dailyMarks, bodyMeasures, settingsRows] =
        await Promise.all([
          db.select().from(schema.entries).orderBy(schema.entries.id),
          db.select().from(schema.conditionLogs).orderBy(schema.conditionLogs.id),
          db.select().from(schema.dailyMarks).orderBy(schema.dailyMarks.localDate),
          db.select().from(schema.bodyMeasures).orderBy(schema.bodyMeasures.id),
          db.select().from(schema.settings).where(eq(schema.settings.id, 1)),
        ]);
      const saved = settingsRows[0];
      const data: ExportData = {
        entries: entries.map((row) => ({
          scene: row.scene,
          exercise: row.exercise,
          weightKg: row.weightKg,
          sets: row.sets,
          reps: row.reps,
          condition: row.condition,
          status: row.status,
          localDate: row.localDate,
          createdAt: row.createdAt.toISOString(),
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        })),
        conditions: conditions.map((row) => ({
          value: row.value,
          localDate: row.localDate,
          createdAt: row.createdAt.toISOString(),
        })),
        dailyMarks: dailyMarks.map((row) => ({
          localDate: row.localDate,
          item: row.item,
          done: row.done,
        })),
        bodyMeasures: bodyMeasures.map((row) => ({
          weightKg: row.weightKg,
          heightCm: row.heightCm,
          localDate: row.localDate,
          createdAt: row.createdAt.toISOString(),
        })),
        settings: saved
          ? {
              reminderMode: saved.reminderMode,
              reminderTime: saved.reminderTime,
              reminderTimeDaily: saved.reminderTimeDaily,
              reminderTimeGym: saved.reminderTimeGym,
              reminderTimeHome: saved.reminderTimeHome,
              ageYears: saved.ageYears,
              weightReminderDays: saved.weightReminderDays,
              heightReminderDays: saved.heightReminderDays,
            }
          : null,
      };
      return {
        app: "exercise-management" as const,
        version: 1 as const,
        exportedAt: new Date().toISOString(),
        data,
      };
    },
  }),

  importData: defineAction({
    description:
      "Imports records from an exported JSON payload. Mode 'merge' only adds rows that are not already present and keeps current settings, so existing records are never overwritten; mode 'replace' deletes all current records first and restores the payload, including settings.",
    request: z.object({
      mode: z.enum(["merge", "replace"]),
      data: exportDataSchema,
    }),
    response: z.object({
      ok: z.literal(true),
      mode: z.enum(["merge", "replace"]),
      imported: importCountsSchema,
      skipped: importCountsSchema,
      settingsApplied: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const incoming = args.data;

      // One mark per day per item; if the file repeats a pair, the last wins.
      const dailyByKey = new Map<string, ExportData["dailyMarks"][number]>();
      for (const mark of incoming.dailyMarks) {
        dailyByKey.set(`${mark.localDate}|${mark.item}`, mark);
      }
      const incomingDaily = [...dailyByKey.values()];

      let newEntries = incoming.entries;
      let newConditions = incoming.conditions;
      let newDaily = incomingDaily;
      let newBody = incoming.bodyMeasures;

      if (args.mode === "merge") {
        const [entries, conditions, dailyMarks, bodyMeasures] = await Promise.all([
          db.select().from(schema.entries),
          db.select().from(schema.conditionLogs),
          db.select().from(schema.dailyMarks),
          db.select().from(schema.bodyMeasures),
        ]);
        newEntries = pickNew(
          incoming.entries,
          entries.map((row) =>
            entryKey({
              scene: row.scene,
              exercise: row.exercise,
              weightKg: row.weightKg,
              sets: row.sets,
              reps: row.reps,
              condition: row.condition,
              status: row.status,
              localDate: row.localDate,
              createdAt: row.createdAt.toISOString(),
              completedAt: row.completedAt ? row.completedAt.toISOString() : null,
            }),
          ),
          entryKey,
        );
        newConditions = pickNew(
          incoming.conditions,
          conditions.map((row) =>
            conditionKey({
              value: row.value,
              localDate: row.localDate,
              createdAt: row.createdAt.toISOString(),
            }),
          ),
          conditionKey,
        );
        const existingDaily = new Set(
          dailyMarks.map((row) => `${row.localDate}|${row.item}`),
        );
        newDaily = incomingDaily.filter(
          (mark) => !existingDaily.has(`${mark.localDate}|${mark.item}`),
        );
        newBody = pickNew(
          incoming.bodyMeasures,
          bodyMeasures.map((row) =>
            bodyMeasureKey({
              weightKg: row.weightKg,
              heightCm: row.heightCm,
              localDate: row.localDate,
              createdAt: row.createdAt.toISOString(),
            }),
          ),
          bodyMeasureKey,
        );
      }

      const statements: BatchItem<"sqlite">[] = [];
      if (args.mode === "replace") {
        statements.push(
          db.delete(schema.entries),
          db.delete(schema.conditionLogs),
          db.delete(schema.dailyMarks),
          db.delete(schema.bodyMeasures),
        );
      }
      for (const chunk of chunked(newEntries, 200)) {
        statements.push(
          db.insert(schema.entries).values(
            chunk.map((row) => ({
              scene: row.scene,
              exercise: row.exercise,
              weightKg: row.weightKg,
              sets: row.sets,
              reps: row.reps,
              condition: row.condition,
              status: row.status,
              localDate: row.localDate,
              createdAt: new Date(row.createdAt),
              completedAt: row.completedAt ? new Date(row.completedAt) : null,
            })),
          ),
        );
      }
      for (const chunk of chunked(newConditions, 200)) {
        statements.push(
          db.insert(schema.conditionLogs).values(
            chunk.map((row) => ({
              value: row.value,
              localDate: row.localDate,
              createdAt: new Date(row.createdAt),
            })),
          ),
        );
      }
      for (const chunk of chunked(newDaily, 200)) {
        statements.push(
          db.insert(schema.dailyMarks).values(
            chunk.map((row) => ({
              localDate: row.localDate,
              item: row.item,
              done: row.done,
            })),
          ),
        );
      }
      for (const chunk of chunked(newBody, 200)) {
        statements.push(
          db.insert(schema.bodyMeasures).values(
            chunk.map((row) => ({
              weightKg: row.weightKg,
              heightCm: row.heightCm,
              localDate: row.localDate,
              createdAt: new Date(row.createdAt),
            })),
          ),
        );
      }

      const settingsApplied = args.mode === "replace" && incoming.settings != null;
      if (settingsApplied && incoming.settings) {
        const restoredSettings = {
          reminderMode: incoming.settings.reminderMode,
          reminderTime: incoming.settings.reminderTime,
          reminderTimeDaily: incoming.settings.reminderTimeDaily,
          reminderTimeGym: incoming.settings.reminderTimeGym,
          reminderTimeHome: incoming.settings.reminderTimeHome,
          ageYears: incoming.settings.ageYears ?? null,
          weightReminderDays:
            incoming.settings.weightReminderDays === undefined
              ? DEFAULT_SETTINGS.weightReminderDays
              : incoming.settings.weightReminderDays,
          heightReminderDays:
            incoming.settings.heightReminderDays === undefined
              ? DEFAULT_SETTINGS.heightReminderDays
              : incoming.settings.heightReminderDays,
        };
        statements.push(
          db
            .insert(schema.settings)
            .values({ id: 1, ...restoredSettings })
            .onConflictDoUpdate({
              target: schema.settings.id,
              set: { ...restoredSettings, updatedAt: new Date() },
            }),
        );
      }

      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();

      return {
        ok: true as const,
        mode: args.mode,
        imported: {
          entries: newEntries.length,
          conditions: newConditions.length,
          dailyMarks: newDaily.length,
          bodyMeasures: newBody.length,
        },
        skipped: {
          entries: incoming.entries.length - newEntries.length,
          conditions: incoming.conditions.length - newConditions.length,
          dailyMarks: incoming.dailyMarks.length - newDaily.length,
          bodyMeasures: incoming.bodyMeasures.length - newBody.length,
        },
        settingsApplied,
      };
    },
  }),
} satisfies ActionsModule;
