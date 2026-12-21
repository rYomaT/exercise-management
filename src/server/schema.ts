import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// One workout record. Created before the exercise (exercise + weight,
// status "planned"), completed after it (sets + reps, status "done").
// Gym and home share this table so they form one timeline.
export const entries = sqliteTable("entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  scene: text("scene", { enum: ["gym", "home"] }).notNull(),
  exercise: text("exercise").notNull(),
  weightKg: real("weight_kg"),
  sets: integer("sets"),
  reps: integer("reps"),
  condition: integer("condition"),
  status: text("status", { enum: ["planned", "done"] }).notNull().default("planned"),
  localDate: text("local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  completedAt: integer("completed_at", { mode: "timestamp_ms" }),
});

// "How do I feel right now", recorded first, before anything else.
// Kept separate so a condition-only day still counts and charts.
export const conditionLogs = sqliteTable("condition_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  value: integer("value").notNull(),
  localDate: text("local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Daily awareness marks (posture, breathing, walking, water, sleep, food).
// One row per day per item; done toggles.
export const dailyMarks = sqliteTable(
  "daily_marks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    localDate: text("local_date").notNull(),
    item: text("item", {
      enum: ["posture", "breathing", "walking", "water", "sleep", "food"],
    }).notNull(),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [uniqueIndex("daily_marks_date_item").on(table.localDate, table.item)],
);

export const bodyMeasures = sqliteTable("body_measures", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  weightKg: real("weight_kg").notNull(),
  heightCm: real("height_cm"),
  localDate: text("local_date").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Single-row settings (id = 1). Absent row means the defaults in actions.ts.
// ageYears is optional profile info (null = not provided, so age is not
// factored into advice). The measure reminder columns hold an interval in
// days; null means that reminder is off.
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  reminderMode: text("reminder_mode", { enum: ["none", "daily", "scene"] })
    .notNull()
    .default("daily"),
  reminderTime: text("reminder_time").notNull().default("20:00"),
  reminderTimeDaily: text("reminder_time_daily").notNull().default("08:00"),
  reminderTimeGym: text("reminder_time_gym").notNull().default("17:00"),
  reminderTimeHome: text("reminder_time_home").notNull().default("21:00"),
  ageYears: integer("age_years"),
  weightReminderDays: integer("weight_reminder_days").default(7),
  heightReminderDays: integer("height_reminder_days").default(30),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
