import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
Bar,
CartesianGrid,
ComposedChart,
Legend,
Line,
LineChart,
ResponsiveContainer,
Tooltip,
XAxis,
YAxis,
} from "recharts";
import {
Bell,
ChartLine,
Check,
Copy,
Download,
Dumbbell,
Droplets,
Flame,
Footprints,
Home,
Minus,
Moon,
Pencil,
PersonStanding,
Plus,
Salad,
Scale,
Settings,
Sun,
Trash2,
Upload,
Wind,
X,
type LucideIcon,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

setFailureNoticeText(() => "保存できませんでした。もう一度試してね。");

type State = ApiResponse<typeof api, "getState">;
type Entry = State["entries"][number];
type ExportPayload = ApiResponse<typeof api, "exportData">;
type ImportData = ExportPayload["data"];
type Scene = "gym" | "home";
type Tab = "today" | "timeline" | "review" | "settings";
type DailyItem = State["dailyMarks"][number]["item"];

const CONDITIONS = [
  { value: 1, label: "しんどい" },
  { value: 2, label: "疲れ気味" },
  { value: 3, label: "普通" },
  { value: 4, label: "良い" },
  { value: 5, label: "絶好調" },
] as const;

const DAILY_ITEMS: { key: DailyItem; label: string; hint: string; Icon: LucideIcon }[] = [
  { key: "posture", label: "姿勢", hint: "背筋を伸ばす", Icon: PersonStanding },
  { key: "breathing", label: "呼吸", hint: "深く、ゆっくり", Icon: Wind },
  { key: "walking", label: "歩き方", hint: "かかとから着地", Icon: Footprints },
  { key: "water", label: "水分", hint: "こまめに飲む", Icon: Droplets },
  { key: "sleep", label: "睡眠", hint: "質を意識する", Icon: Moon },
  { key: "food", label: "食事の意識", hint: "よく噛む・腹八分", Icon: Salad },
];

const GYM_PRESETS = [
  "ベンチプレス",
  "スクワット",
  "デッドリフト",
  "ラットプルダウン",
  "ショルダープレス",
  "ローイング",
];
const HOME_PRESETS = [
  "ストレッチ",
  "腕立て伏せ",
  "自重スクワット",
  "プランク（秒）",
  "腹筋",
  "懸垂",
];

function todayStr(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function shiftDate(dateStr: string, days: number): string {
  const date = new Date(`${dateStr}T00:00:00`);
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDateJa(dateStr: string): string {
  const date = new Date(`${dateStr}T00:00:00`);
  const weekday = ["日", "月", "火", "水", "木", "金", "土"][date.getDay()] ?? "";
  return `${date.getMonth() + 1}月${date.getDate()}日（${weekday}）`;
}

function shortDate(dateStr: string): string {
  const date = new Date(`${dateStr}T00:00:00`);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function fmtNum(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

function conditionLabel(value: number | null | undefined): string {
  return CONDITIONS.find((c) => c.value === value)?.label ?? "";
}

const MEASURE_FREQUENCIES: { days: number | null; label: string }[] = [
  { days: null, label: "オフ" },
  { days: 1, label: "毎日" },
  { days: 7, label: "週1回" },
  { days: 14, label: "2週に1回" },
  { days: 30, label: "月1回" },
  { days: 90, label: "3か月に1回" },
];

function measureFrequencyLabel(days: number | null): string {
  return MEASURE_FREQUENCIES.find((f) => f.days === days)?.label ?? "";
}

type MeasureStatus = {
  due: boolean;
  lastDate: string | null;
  nextDate: string | null;
};

// Due when the interval has passed since the last measurement, or when there
// is no measurement yet. A null interval means the reminder is off.
function measureStatus(
  lastDate: string | null,
  intervalDays: number | null,
  today: string,
): MeasureStatus {
  if (intervalDays == null) return { due: false, lastDate, nextDate: null };
  if (lastDate == null) return { due: true, lastDate: null, nextDate: today };
  const nextDate = shiftDate(lastDate, intervalDays);
  return { due: today >= nextDate, lastDate, nextDate };
}

function lastMeasureDates(data: State): { weight: string | null; height: string | null } {
  const weight = data.bodyMeasures[0]?.localDate ?? null;
  const height =
    data.bodyMeasures.find((b) => b.heightCm != null)?.localDate ?? null;
  return { weight, height };
}

export function App() {
  const queryClient = useQueryClient();
  const today = todayStr();
  const [tab, setTab] = useState<Tab>("today");
  const [notice, setNotice] = useState("");
  const [scene, setScene] = useState<Scene>("gym");
  const [exercise, setExercise] = useState(GYM_PRESETS[0] ?? "");
  const [customExercise, setCustomExercise] = useState("");
  const [weight, setWeight] = useState(20);
  const pendingRef = useRef<HTMLDivElement>(null);

  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const fail = (message: string) => () => setNotice(message);

  const setCondition = useMutation({
    mutationFn: (value: number) => api.setCondition({ value, localDate: today }),
    onSuccess: () => setNotice("コンディションを記録したよ。"),
    onError: fail("コンディションを保存できませんでした。"),
    onSettled: invalidate,
  });
  const createEntry = useMutation({
    mutationFn: () =>
      api.createEntry({
        scene,
        exercise: exercise.trim(),
        weightKg: scene === "gym" ? weight : null,
        condition: conditionToday?.value ?? null,
        localDate: today,
      }),
    onSuccess: () => {
      setNotice("運動前を記録したよ。終わったらセットと回数を入れてね。");
      window.setTimeout(
        () => pendingRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
        350,
      );
    },
    onError: fail("記録を保存できませんでした。"),
    onSettled: invalidate,
  });
  const toggleDaily = useMutation({
    mutationFn: (args: { item: DailyItem; done: boolean }) =>
      api.toggleDaily({ localDate: today, ...args }),
    onError: fail("保存できませんでした。"),
    onSettled: invalidate,
  });

  const data = state.data;
  const conditionToday = data?.conditions.find((c) => c.localDate === today);
  const dailyToday = useMemo(() => {
    const map = new Map<DailyItem, boolean>();
    for (const mark of data?.dailyMarks ?? []) {
      if (mark.localDate === today) map.set(mark.item, mark.done);
    }
    return map;
  }, [data, today]);
  const dailyCount = DAILY_ITEMS.filter((item) => dailyToday.get(item.key)).length;

  const streak = useMemo(() => {
    if (!data) return 0;
    const days = new Set<string>();
    for (const e of data.entries) days.add(e.localDate);
    for (const c of data.conditions) days.add(c.localDate);
    for (const m of data.dailyMarks) if (m.done) days.add(m.localDate);
    for (const b of data.bodyMeasures) days.add(b.localDate);
    let cursor = days.has(today) ? today : shiftDate(today, -1);
    let count = 0;
    while (days.has(cursor)) {
      count += 1;
      cursor = shiftDate(cursor, -1);
    }
    return count;
  }, [data, today]);

  const pending = (data?.entries ?? []).filter((e) => e.status === "planned");
  const presets = scene === "gym" ? GYM_PRESETS : HOME_PRESETS;
  const historyExercises = useMemo(() => {
    const seen: string[] = [];
    for (const e of data?.entries ?? []) {
      if (e.scene === scene && !presets.includes(e.exercise) && !seen.includes(e.exercise)) {
        seen.push(e.exercise);
      }
    }
    return seen.slice(0, 6);
  }, [data, scene, presets]);
  const lastRecord = (data?.entries ?? []).find(
    (e) => e.exercise === exercise && e.status === "done",
  );

  const pickScene = (next: Scene) => {
    setScene(next);
    const first = (next === "gym" ? GYM_PRESETS : HOME_PRESETS)[0] ?? "";
    pickExercise(first, next);
  };
  const pickExercise = (name: string, forScene: Scene = scene) => {
    setExercise(name);
    const last = (data?.entries ?? []).find(
      (e) => e.scene === forScene && e.exercise === name && e.status === "done",
    );
    if (last?.weightKg != null) setWeight(last.weightKg);
  };

  const reminderMessage = useMemo(() => {
    if (!data) return "";
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const nowTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const settings = data.settings;
    const recordedToday =
      conditionToday != null ||
      data.entries.some((e) => e.localDate === today) ||
      dailyCount > 0;
    if (settings.reminderMode === "daily") {
      if (nowTime >= settings.reminderTime && !recordedToday) {
        return "今日の記録、まだだよ。コンディションだけでも押しておこう。";
      }
    }
    if (settings.reminderMode === "scene") {
      if (nowTime >= settings.reminderTimeDaily && dailyCount === 0) {
        return "日常の意識、今日はまだだよ。姿勢と呼吸からどうぞ。";
      }
      if (
        nowTime >= settings.reminderTimeGym &&
        !data.entries.some((e) => e.localDate === today && e.scene === "gym")
      ) {
        return "ジムの記録はどう？行かない日は家で軽くでも大丈夫。";
      }
      if (
        nowTime >= settings.reminderTimeHome &&
        !data.entries.some((e) => e.localDate === today && e.scene === "home")
      ) {
        return "家でストレッチや自重、少しだけどう？";
      }
    }
    return "";
  }, [data, today, conditionToday, dailyCount]);

  const measureMessages = useMemo(() => {
    if (!data) return [];
    const last = lastMeasureDates(data);
    const messages: string[] = [];
    const weight = measureStatus(last.weight, data.settings.weightReminderDays, today);
    if (weight.due) {
      messages.push(
        weight.lastDate
          ? `体重を測る頃だよ。前回は${formatDateJa(weight.lastDate)}（${measureFrequencyLabel(data.settings.weightReminderDays)}ごと）。`
          : `体重の記録がまだないよ。まずは一度測ってみよう（${measureFrequencyLabel(data.settings.weightReminderDays)}ごとにお知らせ）。`,
      );
    }
    const height = measureStatus(last.height, data.settings.heightReminderDays, today);
    if (height.due) {
      messages.push(
        height.lastDate
          ? `身長を測る頃だよ。前回は${formatDateJa(height.lastDate)}（${measureFrequencyLabel(data.settings.heightReminderDays)}ごと）。`
          : `身長の記録がまだないよ。体重と一緒に測ってみよう（${measureFrequencyLabel(data.settings.heightReminderDays)}ごとにお知らせ）。`,
      );
    }
    return messages;
  }, [data, today]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-32">
        {state.isPending && <p className="py-16 text-center text-[var(--dim)]">読み込み中…</p>}
        {state.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--danger)]">記録を読み込めませんでした。</p>
            <button
              type="button"
              onClick={() => state.refetch()}
              className="mt-4 rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-[var(--on-accent)]"
            >
              もう一度読み込む
            </button>
          </div>
        )}

        {data && tab === "today" && (
          <>
            <header className="flex items-end justify-between gap-3 pb-2 pt-5">
              <div>
                <p className="font-display text-2xl font-black">{formatDateJa(today)}</p>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  強くなって、長く健康でいること
                </p>
              </div>
              <div className="flex items-center gap-1.5 rounded-full bg-[var(--amber-soft)] px-3.5 py-2 text-[var(--amber)]">
                <Flame size={18} aria-hidden />
                <span className="font-display text-lg font-black leading-none">
                  {streak}日
                </span>
                <span className="text-xs font-bold">継続</span>
              </div>
            </header>

            {reminderMessage && (
              <p className="mt-2 flex items-start gap-2 rounded-[var(--radius)] bg-[var(--amber-soft)] px-4 py-3 text-sm font-bold text-[var(--amber)]">
                <Bell size={18} className="mt-0.5 shrink-0" aria-hidden />
                {reminderMessage}
              </p>
            )}
            {measureMessages.map((message) => (
              <p
                key={message}
                className="mt-2 flex items-start gap-2 rounded-[var(--radius)] bg-[var(--amber-soft)] px-4 py-3 text-sm font-bold text-[var(--amber)]"
              >
                <Scale size={18} className="mt-0.5 shrink-0" aria-hidden />
                {message}
              </p>
            ))}
            {notice && (
              <p
                role="status"
                className="mt-2 rounded-[var(--radius)] bg-[var(--surface-2)] px-4 py-3 text-sm font-bold"
              >
                {notice}
              </p>
            )}

            {/* 今日の輪 */}
            <section
              aria-label="今日の日常の意識"
              className="mt-4 flex items-center gap-5 rounded-[var(--radius)] bg-[var(--surface)] p-5"
            >
              <DailyRing count={dailyCount} total={DAILY_ITEMS.length} />
              <div>
                <h2 className="font-display text-xl font-black">今日の輪</h2>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                  日常の意識が芯。姿勢・呼吸・歩き方・水分・睡眠・食事。
                  意識できたら、下のタイルを押すだけ。
                </p>
              </div>
            </section>

            {/* Step 1: condition */}
            <section aria-label="今のコンディション" className="mt-8">
              <StepHeading step={1} title="今のコンディション" note="まず、ここから" />
              <div className="mt-3 grid grid-cols-5 gap-2">
                {CONDITIONS.map((c) => {
                  const selected = conditionToday?.value === c.value;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`コンディション ${c.label}`}
                      disabled={setCondition.isPending}
                      onClick={() => setCondition.mutate(c.value)}
                      className={`flex min-h-24 flex-col items-center justify-end gap-2 rounded-[var(--radius)] px-1 pb-3 pt-3 transition-colors ${
                        selected
                          ? "bg-[var(--amber)] text-[#2b1d02]"
                          : "bg-[var(--surface)] text-[var(--dim)]"
                      }`}
                    >
                      <span className="flex items-end gap-[3px]" aria-hidden>
                        {[1, 2, 3, 4, 5].map((bar) => (
                          <span
                            key={bar}
                            className={`w-[5px] rounded-full ${
                              bar <= c.value
                                ? selected
                                  ? "bg-[#2b1d02]"
                                  : "bg-[var(--amber)]"
                                : "bg-[var(--border)]"
                            }`}
                            style={{ height: 6 + bar * 5 }}
                          />
                        ))}
                      </span>
                      <span className="text-[13px] font-bold leading-tight">{c.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Step 2: exercise + weight */}
            <section aria-label="運動前の記録" className="mt-10">
              <StepHeading step={2} title="運動前に決める" note="種目と重量" />
              <div
                role="group"
                aria-label="場所"
                className="mt-3 grid grid-cols-2 gap-2 rounded-full bg-[var(--surface)] p-1.5"
              >
                {(
                  [
                    { key: "gym", label: "ジム", Icon: Dumbbell },
                    { key: "home", label: "家", Icon: Home },
                  ] as const
                ).map(({ key, label, Icon }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={scene === key}
                    onClick={() => pickScene(key)}
                    className={`flex min-h-14 items-center justify-center gap-2 rounded-full font-display text-lg font-black ${
                      scene === key
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "text-[var(--dim)]"
                    }`}
                  >
                    <Icon size={22} aria-hidden />
                    {label}
                  </button>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {[...presets, ...historyExercises].map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={exercise === name}
                    onClick={() => pickExercise(name)}
                    className={`min-h-12 rounded-full px-4 py-2.5 text-base font-bold ${
                      exercise === name
                        ? "bg-[var(--text)] text-[var(--bg)]"
                        : "bg-[var(--surface)] text-[var(--text)]"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>

              <form
                className="mt-3 flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = customExercise.trim();
                  if (!name) return;
                  pickExercise(name);
                  setCustomExercise("");
                }}
              >
                <input
                  {...FIELDS.createEntry.exercise}
                  aria-label="種目を自分で入力"
                  placeholder="種目を自分で入力"
                  value={customExercise}
                  onChange={(event) => setCustomExercise(event.target.value)}
                  className="min-h-12 flex-1 rounded-full bg-[var(--surface)] px-4 text-base outline-none placeholder:text-[var(--dim)]"
                />
                <button
                  type="submit"
                  className="min-h-12 shrink-0 rounded-full bg-[var(--surface-2)] px-5 font-bold"
                >
                  選ぶ
                </button>
              </form>

              {lastRecord && (
                <p className="mt-3 text-sm font-bold text-[var(--dim)]">
                  前回（{formatDateJa(lastRecord.localDate)}）：
                  {lastRecord.weightKg != null && `${fmtNum(lastRecord.weightKg)}kg × `}
                  {lastRecord.reps ?? "-"}回 × {lastRecord.sets ?? "-"}セット
                </p>
              )}

              {scene === "gym" && (
                <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4">
                  <p className="text-sm font-bold text-[var(--dim)]">重量（kg）</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <StepperButton
                      label="重量を5kg減らす"
                      text="-5"
                      onClick={() => setWeight((w) => Math.max(0, w - 5))}
                    />
                    <StepperButton
                      label="重量を2.5kg減らす"
                      text="-2.5"
                      onClick={() => setWeight((w) => Math.max(0, w - 2.5))}
                    />
                    <input
                      {...FIELDS.createEntry.weightKg}
                      aria-label="重量（kg）"
                      inputMode="decimal"
                      value={fmtNum(weight)}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (!Number.isNaN(parsed)) setWeight(Math.max(0, parsed));
                      }}
                      className="font-display w-24 bg-transparent text-center text-4xl font-black outline-none"
                    />
                    <StepperButton
                      label="重量を2.5kg増やす"
                      text="+2.5"
                      onClick={() => setWeight((w) => w + 2.5)}
                    />
                    <StepperButton
                      label="重量を5kg増やす"
                      text="+5"
                      onClick={() => setWeight((w) => w + 5)}
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={!conditionToday || !exercise.trim() || createEntry.isPending}
                onClick={() => createEntry.mutate()}
                className="font-display mt-4 min-h-16 w-full rounded-full bg-[var(--accent)] text-xl font-black text-[var(--on-accent)] disabled:opacity-40"
              >
                {exercise.trim() || "種目"}を運動前に記録
              </button>
              {!conditionToday && (
                <p className="mt-2 text-center text-sm font-bold text-[var(--amber)]">
                  先に上のコンディションを押してね。それが最初の記録。
                </p>
              )}
            </section>

            {/* Step 3: sets + reps */}
            <section aria-label="運動後の記録" className="mt-10" ref={pendingRef}>
              <StepHeading step={3} title="運動後に仕上げる" note="セットと回数" />
              {pending.length === 0 ? (
                <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-5 text-center text-sm text-[var(--dim)]">
                  運動前の記録がここに残るよ。終わったらセットと回数を足して仕上げよう。
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {pending.map((entry) => (
                    <PendingCard
                      key={entry.id}
                      entry={entry}
                      lastDone={data.entries.find(
                        (e) => e.exercise === entry.exercise && e.status === "done",
                      )}
                      onNotice={setNotice}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Daily awareness */}
            <section aria-label="日常の意識" className="mt-12">
              <h2 className="font-display text-xl font-black">
                日常の意識 <span className="text-[var(--accent)]">{dailyCount}/6</span>
              </h2>
              <p className="mt-1 text-sm text-[var(--dim)]">
                ジムや家より、毎日の意識が芯。できたら押すだけ。
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2.5 md:grid-cols-3">
                {DAILY_ITEMS.map(({ key, label, hint, Icon }) => {
                  const done = dailyToday.get(key) ?? false;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={done}
                      aria-label={`${label}を意識できた`}
                      onClick={() => toggleDaily.mutate({ item: key, done: !done })}
                      className={`relative flex min-h-28 flex-col items-start justify-between rounded-[var(--radius)] p-4 text-left ${
                        done
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "bg-[var(--surface)]"
                      }`}
                    >
                      <Icon size={26} aria-hidden />
                      <span>
                        <span className="font-display block text-lg font-black leading-tight">
                          {label}
                        </span>
                        <span
                          className={`mt-0.5 block text-xs font-bold ${
                            done ? "" : "text-[var(--dim)]"
                          }`}
                        >
                          {hint}
                        </span>
                      </span>
                      {done && (
                        <span className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--on-accent)] text-[var(--accent)]">
                          <Check size={16} strokeWidth={3.5} aria-hidden />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            <BodyMeasureCard data={data} today={today} onNotice={setNotice} />
          </>
        )}

        {data && tab !== "today" && notice && (
          <p
            role="status"
            className="mt-4 rounded-[var(--radius)] bg-[var(--surface-2)] px-4 py-3 text-sm font-bold"
          >
            {notice}
          </p>
        )}
        {data && tab === "timeline" && (
          <Timeline data={data} today={today} onNotice={setNotice} goToday={() => setTab("today")} />
        )}
        {data && tab === "review" && <Review data={data} today={today} streak={streak} />}
        {data && tab === "settings" && (
          <SettingsPanel
            key={JSON.stringify(data.settings)}
            data={data}
            onNotice={setNotice}
          />
        )}
      </main>

      <nav
        aria-label="画面切り替え"
        className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-[var(--border)] bg-[var(--surface)]"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-4">
          {(
            [
              { key: "today", label: "今日", Icon: Sun },
              { key: "timeline", label: "タイムライン", Icon: Dumbbell },
              { key: "review", label: "振り返り", Icon: ChartLine },
              { key: "settings", label: "設定", Icon: Settings },
            ] as const
          ).map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={`flex min-h-16 flex-col items-center justify-center gap-1 py-2 text-xs font-bold ${
                tab === key ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <Icon size={24} aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function StepHeading({ step, title, note }: { step: number; title: string; note: string }) {
  return (
    <h2 className="flex items-baseline gap-2.5">
      <span className="font-display flex h-8 w-8 shrink-0 translate-y-1 items-center justify-center self-center rounded-full bg-[var(--accent)] text-base font-black text-[var(--on-accent)]">
        {step}
      </span>
      <span className="font-display text-xl font-black">{title}</span>
      <span className="text-sm font-bold text-[var(--dim)]">{note}</span>
    </h2>
  );
}

function DailyRing({ count, total }: { count: number; total: number }) {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const filled = total === 0 ? 0 : count / total;
  return (
    <div className="relative h-24 w-24 shrink-0" role="img" aria-label={`日常の意識 ${count}/${total}`}>
      <svg viewBox="0 0 96 96" className="h-24 w-24 -rotate-90">
        <circle cx="48" cy="48" r={radius} fill="none" stroke="var(--border)" strokeWidth="9" />
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - filled)}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-2xl font-black leading-none">
          {count}
          <span className="text-base text-[var(--dim)]">/{total}</span>
        </span>
      </div>
    </div>
  );
}

function StepperButton({
  label,
  text,
  onClick,
}: {
  label: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="font-display min-h-14 min-w-14 rounded-full bg-[var(--surface-2)] px-2 text-base font-black"
    >
      {text}
    </button>
  );
}

function CountStepper({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
}) {
  return (
    <div className="flex-1">
      <p className="text-center text-sm font-bold text-[var(--dim)]">{label}</p>
      <div className="mt-1.5 flex items-center justify-between gap-1.5">
        <button
          type="button"
          aria-label={`${label}を減らす`}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)]"
        >
          <Minus size={24} aria-hidden />
        </button>
        <span className="font-display text-4xl font-black tabular-nums">{value}</span>
        <button
          type="button"
          aria-label={`${label}を増やす`}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)]"
        >
          <Plus size={24} aria-hidden />
        </button>
      </div>
    </div>
  );
}

function PendingCard({
  entry,
  lastDone,
  onNotice,
}: {
  entry: Entry;
  lastDone: Entry | undefined;
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [sets, setSets] = useState(lastDone?.sets ?? 3);
  const [reps, setReps] = useState(lastDone?.reps ?? 10);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  const complete = useMutation({
    mutationFn: () => api.completeEntry({ id: entry.id, sets, reps }),
    onSuccess: () => onNotice(`おつかれさま！${entry.exercise}を記録したよ。`),
    onError: () => onNotice("保存できませんでした。もう一度試してね。"),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteEntry({ id: entry.id }),
    onSuccess: () => onNotice("運動前の記録を取り消したよ。"),
    onError: () => onNotice("取り消せませんでした。"),
    onSettled: invalidate,
  });

  return (
    <article className="rounded-[var(--radius)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-black">
            {entry.scene === "gym" ? "ジム" : "家"}・{entry.exercise}
            {entry.weightKg != null && (
              <span className="text-[var(--accent)]"> {fmtNum(entry.weightKg)}kg</span>
            )}
          </h3>
          <p className="mt-0.5 text-sm text-[var(--dim)]">
            {formatDateJa(entry.localDate)}
            {entry.condition != null && `・コンディション ${conditionLabel(entry.condition)}`}
          </p>
        </div>
        {confirmDelete ? (
          <span className="flex shrink-0 gap-1.5">
            <button
              type="button"
              onClick={() => remove.mutate()}
              className="min-h-11 rounded-full bg-[var(--danger)] px-3.5 text-sm font-bold text-white"
            >
              消す
            </button>
            <button
              type="button"
              aria-label="取り消しをやめる"
              onClick={() => setConfirmDelete(false)}
              className="flex min-h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-2)]"
            >
              <X size={18} aria-hidden />
            </button>
          </span>
        ) : (
          <button
            type="button"
            aria-label={`${entry.exercise}の運動前の記録を取り消す`}
            onClick={() => setConfirmDelete(true)}
            className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
          >
            <Trash2 size={18} aria-hidden />
          </button>
        )}
      </div>
      <div className="mt-3 flex gap-4">
        <CountStepper label="セット" value={sets} onChange={setSets} min={1} max={50} />
        <CountStepper label="回数" value={reps} onChange={setReps} min={0} max={1000} />
      </div>
      <button
        type="button"
        disabled={complete.isPending}
        onClick={() => complete.mutate()}
        className="font-display mt-4 min-h-14 w-full rounded-full bg-[var(--accent)] text-lg font-black text-[var(--on-accent)] disabled:opacity-50"
      >
        終わった！記録する
      </button>
    </article>
  );
}

function BodyMeasureCard({
  data,
  today,
  onNotice,
}: {
  data: State;
  today: string;
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const latest = data.bodyMeasures[0];
  const previous = data.bodyMeasures[1];
  const [weightInput, setWeightInput] = useState("");
  const [heightInput, setHeightInput] = useState("");
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: (args: { weightKg: number; heightCm: number | null }) =>
      api.saveBodyMeasure({ ...args, localDate: today }),
    onSuccess: () => {
      setWeightInput("");
      setHeightInput("");
      setError("");
      onNotice("体重を記録したよ。");
    },
    onError: () => setError("保存できませんでした。数値を確認してね。"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  const submit = () => {
    const weightKg = Number(weightInput);
    if (!weightInput.trim() || Number.isNaN(weightKg) || weightKg < 20 || weightKg > 300) {
      setError("体重を20〜300kgの範囲で入力してね。");
      return;
    }
    const heightCm = heightInput.trim() ? Number(heightInput) : null;
    if (heightCm != null && (Number.isNaN(heightCm) || heightCm < 100 || heightCm > 250)) {
      setError("身長は100〜250cmの範囲で入力してね。");
      return;
    }
    save.mutate({ weightKg, heightCm });
  };

  const diff = latest && previous ? latest.weightKg - previous.weightKg : null;

  return (
    <section aria-label="体重と身長" className="mt-12">
      <h2 className="font-display text-xl font-black">体重・身長</h2>
      {latest ? (
        <p className="mt-1 text-sm font-bold text-[var(--dim)]">
          最新 {fmtNum(latest.weightKg)}kg
          {latest.heightCm != null && `・${fmtNum(latest.heightCm)}cm`}
          （{formatDateJa(latest.localDate)}）
          {diff != null && diff !== 0 && (
            <span className="text-[var(--accent)]">
              {" "}
              前回から{diff > 0 ? "+" : ""}
              {fmtNum(diff)}kg
            </span>
          )}
        </p>
      ) : (
        <p className="mt-1 text-sm text-[var(--dim)]">家で測ったら、ここに残しておこう。</p>
      )}
      <div className="mt-3 flex gap-2">
        <label className="flex flex-1 items-center gap-1 rounded-full bg-[var(--surface)] px-4">
          <input
            {...FIELDS.saveBodyMeasure.weightKg}
            aria-label="体重（kg）"
            inputMode="decimal"
            placeholder="体重"
            value={weightInput}
            onChange={(event) => setWeightInput(event.target.value)}
            className="min-h-14 w-full bg-transparent text-lg font-bold outline-none placeholder:text-[var(--dim)]"
          />
          <span className="shrink-0 font-bold text-[var(--dim)]">kg</span>
        </label>
        <label className="flex flex-1 items-center gap-1 rounded-full bg-[var(--surface)] px-4">
          <input
            {...FIELDS.saveBodyMeasure.heightCm}
            aria-label="身長（cm、任意）"
            inputMode="decimal"
            placeholder="身長"
            value={heightInput}
            onChange={(event) => setHeightInput(event.target.value)}
            className="min-h-14 w-full bg-transparent text-lg font-bold outline-none placeholder:text-[var(--dim)]"
          />
          <span className="shrink-0 font-bold text-[var(--dim)]">cm</span>
        </label>
        <button
          type="button"
          disabled={save.isPending}
          onClick={submit}
          className="min-h-14 shrink-0 rounded-full bg-[var(--accent)] px-5 font-display text-base font-black text-[var(--on-accent)] disabled:opacity-50"
        >
          記録
        </button>
      </div>
      {error && <p className="mt-2 text-sm font-bold text-[var(--danger)]">{error}</p>}
    </section>
  );
}

function Timeline({
  data,
  today,
  onNotice,
  goToday,
}: {
  data: State;
  today: string;
  onNotice: (message: string) => void;
  goToday: () => void;
}) {
  const [filter, setFilter] = useState<"all" | Scene>("all");
  const entries = data.entries.filter((e) => filter === "all" || e.scene === filter);

  type Row =
    | { kind: "entry"; date: string; createdAt: string; entry: Entry }
    | { kind: "body"; date: string; createdAt: string; id: number; weightKg: number; heightCm: number | null };
  const rows: Row[] = [
    ...entries.map(
      (entry): Row => ({
        kind: "entry",
        date: entry.localDate,
        createdAt: entry.createdAt,
        entry,
      }),
    ),
    ...(filter === "all"
      ? data.bodyMeasures.map(
          (b): Row => ({
            kind: "body",
            date: b.localDate,
            createdAt: b.createdAt,
            id: b.id,
            weightKg: b.weightKg,
            heightCm: b.heightCm,
          }),
        )
      : []),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const group = groups.get(row.date) ?? [];
    group.push(row);
    groups.set(row.date, group);
  }

  return (
    <section className="pt-5" aria-label="タイムライン">
      <h2 className="font-display text-2xl font-black">タイムライン</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">ジムと家、ひとつの流れで見返す。</p>
      <div role="group" aria-label="絞り込み" className="mt-4 flex gap-2">
        {(
          [
            { key: "all", label: "全部" },
            { key: "gym", label: "ジム" },
            { key: "home", label: "家" },
          ] as const
        ).map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`min-h-12 flex-1 rounded-full font-display text-base font-black ${
              filter === key
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "bg-[var(--surface)] text-[var(--dim)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {rows.length === 0 && (
        <div className="mt-8 rounded-[var(--radius)] bg-[var(--surface)] px-5 py-10 text-center">
          <p className="font-bold">まだ記録がないよ。</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            「今日」からコンディションを押すところが最初の一歩。
          </p>
          <button
            type="button"
            onClick={goToday}
            className="mt-5 min-h-14 rounded-full bg-[var(--accent)] px-7 font-display text-base font-black text-[var(--on-accent)]"
          >
            今日の記録へ
          </button>
        </div>
      )}

      {[...groups.entries()].map(([date, groupRows]) => {
        const condition = data.conditions.find((c) => c.localDate === date);
        const dailyDone = DAILY_ITEMS.filter((item) =>
          data.dailyMarks.some((m) => m.localDate === date && m.item === item.key && m.done),
        );
        return (
          <div key={date} className="mt-7">
            <h3 className="flex flex-wrap items-baseline gap-x-2.5">
              <span className="font-display text-lg font-black">
                {formatDateJa(date)}
                {date === today && <span className="text-[var(--accent)]"> 今日</span>}
              </span>
              {condition && (
                <span className="text-sm font-bold text-[var(--amber)]">
                  コンディション {conditionLabel(condition.value)}
                </span>
              )}
            </h3>
            {dailyDone.length > 0 && (
              <p className="mt-1 text-sm text-[var(--dim)]">
                日常の意識 {dailyDone.length}/6：{dailyDone.map((i) => i.label).join("・")}
              </p>
            )}
            <div className="mt-2.5 space-y-2.5">
              {groupRows.map((row) =>
                row.kind === "entry" ? (
                  <TimelineEntry
                    key={`entry-${row.entry.id}`}
                    entry={row.entry}
                    onNotice={onNotice}
                    goToday={goToday}
                  />
                ) : (
                  <BodyRow key={`body-${row.id}`} row={row} onNotice={onNotice} />
                ),
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function TimelineEntry({
  entry,
  onNotice,
  goToday,
}: {
  entry: Entry;
  onNotice: (message: string) => void;
  goToday: () => void;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exerciseInput, setExerciseInput] = useState(entry.exercise);
  const [weightInput, setWeightInput] = useState(
    entry.weightKg != null ? String(entry.weightKg) : "",
  );
  const [setsInput, setSetsInput] = useState(entry.sets != null ? String(entry.sets) : "");
  const [repsInput, setRepsInput] = useState(entry.reps != null ? String(entry.reps) : "");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  const update = useMutation({
    mutationFn: () =>
      api.updateEntry({
        id: entry.id,
        exercise: exerciseInput.trim(),
        weightKg: weightInput.trim() ? Number(weightInput) : null,
        sets: setsInput.trim() ? Number(setsInput) : null,
        reps: repsInput.trim() ? Number(repsInput) : null,
      }),
    onSuccess: () => {
      setEditing(false);
      onNotice("記録を直したよ。");
    },
    onError: () => onNotice("直せませんでした。数値を確認してね。"),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteEntry({ id: entry.id }),
    onSuccess: () => onNotice("記録を消したよ。"),
    onError: () => onNotice("消せませんでした。"),
    onSettled: invalidate,
  });

  const SceneIcon = entry.scene === "gym" ? Dumbbell : Home;

  return (
    <article className="rounded-[var(--radius)] bg-[var(--surface)] p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--accent)]">
          <SceneIcon size={21} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="font-display truncate text-base font-black">{entry.exercise}</h4>
          <p className="text-sm font-bold text-[var(--dim)]">
            {entry.status === "done" ? (
              <>
                {entry.weightKg != null && `${fmtNum(entry.weightKg)}kg × `}
                {entry.reps ?? "-"}回 × {entry.sets ?? "-"}セット
              </>
            ) : (
              <>
                運動前{entry.weightKg != null && `・${fmtNum(entry.weightKg)}kg`}
                <span className="text-[var(--amber)]"> 未完了</span>
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          aria-label={`${entry.exercise}を編集`}
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
          className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
        >
          <Pencil size={17} aria-hidden />
        </button>
        {confirmDelete ? (
          <button
            type="button"
            onClick={() => remove.mutate()}
            className="min-h-11 shrink-0 rounded-full bg-[var(--danger)] px-3.5 text-sm font-bold text-white"
          >
            消す
          </button>
        ) : (
          <button
            type="button"
            aria-label={`${entry.exercise}を削除`}
            onClick={() => setConfirmDelete(true)}
            className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
          >
            <Trash2 size={17} aria-hidden />
          </button>
        )}
      </div>

      {entry.status === "planned" && !editing && (
        <button
          type="button"
          onClick={goToday}
          className="mt-3 min-h-12 w-full rounded-full bg-[var(--surface-2)] font-bold"
        >
          セット・回数を入れる
        </button>
      )}

      {editing && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (exerciseInput.trim()) update.mutate();
          }}
        >
          <input
            {...FIELDS.updateEntry.exercise}
            aria-label="種目"
            value={exerciseInput}
            onChange={(event) => setExerciseInput(event.target.value)}
            className="min-h-12 w-full rounded-2xl bg-[var(--surface-2)] px-4 font-bold outline-none"
          />
          <div className="grid grid-cols-3 gap-2">
            <label className="rounded-2xl bg-[var(--surface-2)] px-3 py-1.5">
              <span className="block text-xs font-bold text-[var(--dim)]">重量kg</span>
              <input
                {...FIELDS.updateEntry.weightKg}
                aria-label="重量（kg）"
                inputMode="decimal"
                value={weightInput}
                onChange={(event) => setWeightInput(event.target.value)}
                className="min-h-9 w-full bg-transparent text-lg font-bold outline-none"
              />
            </label>
            <label className="rounded-2xl bg-[var(--surface-2)] px-3 py-1.5">
              <span className="block text-xs font-bold text-[var(--dim)]">セット</span>
              <input
                {...FIELDS.updateEntry.sets}
                aria-label="セット"
                inputMode="numeric"
                value={setsInput}
                onChange={(event) => setSetsInput(event.target.value)}
                className="min-h-9 w-full bg-transparent text-lg font-bold outline-none"
              />
            </label>
            <label className="rounded-2xl bg-[var(--surface-2)] px-3 py-1.5">
              <span className="block text-xs font-bold text-[var(--dim)]">回数</span>
              <input
                {...FIELDS.updateEntry.reps}
                aria-label="回数"
                inputMode="numeric"
                value={repsInput}
                onChange={(event) => setRepsInput(event.target.value)}
                className="min-h-9 w-full bg-transparent text-lg font-bold outline-none"
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={update.isPending || !exerciseInput.trim()}
              className="min-h-12 flex-1 rounded-full bg-[var(--accent)] font-display font-black text-[var(--on-accent)] disabled:opacity-50"
            >
              保存する
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="min-h-12 rounded-full bg-[var(--surface-2)] px-5 font-bold"
            >
              やめる
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

function BodyRow({
  row,
  onNotice,
}: {
  row: { id: number; weightKg: number; heightCm: number | null };
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.deleteBodyMeasure({ id: row.id }),
    onSuccess: () => onNotice("体重の記録を消したよ。"),
    onError: () => onNotice("消せませんでした。"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  return (
    <article className="flex items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] p-4">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--accent)]">
        <PersonStanding size={21} aria-hidden />
      </span>
      <div className="flex-1">
        <h4 className="font-display text-base font-black">体重 {fmtNum(row.weightKg)}kg</h4>
        {row.heightCm != null && (
          <p className="text-sm font-bold text-[var(--dim)]">身長 {fmtNum(row.heightCm)}cm</p>
        )}
      </div>
      {confirmDelete ? (
        <button
          type="button"
          onClick={() => remove.mutate()}
          className="min-h-11 rounded-full bg-[var(--danger)] px-3.5 text-sm font-bold text-white"
        >
          消す
        </button>
      ) : (
        <button
          type="button"
          aria-label="体重の記録を削除"
          onClick={() => setConfirmDelete(true)}
          className="flex min-h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
        >
          <Trash2 size={17} aria-hidden />
        </button>
      )}
    </article>
  );
}

const chartTooltipStyle = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 12,
  color: "var(--text)",
  fontWeight: 700,
} as const;

function Review({ data, today, streak }: { data: State; today: string; streak: number }) {
  const doneEntries = data.entries.filter((e) => e.status === "done");
  const exerciseNames = useMemo(() => {
    const seen: string[] = [];
    for (const e of doneEntries) {
      if (!seen.includes(e.exercise)) seen.push(e.exercise);
    }
    return seen;
  }, [data]);
  const [selected, setSelected] = useState<string | null>(null);
  const exercise = selected && exerciseNames.includes(selected) ? selected : exerciseNames[0];

  const progressData = useMemo(
    () =>
      doneEntries
        .filter((e) => e.exercise === exercise)
        .slice()
        .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.id - b.id)
        .map((e) => ({
          date: shortDate(e.localDate),
          weight: e.weightKg,
          reps: e.reps,
          sets: e.sets,
        })),
    [data, exercise],
  );

  const conditionData = useMemo(() => {
    const latestByDate = new Map<string, number>();
    for (const c of data.conditions) {
      if (!latestByDate.has(c.localDate)) latestByDate.set(c.localDate, c.value);
    }
    return [...latestByDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date: shortDate(date), value }));
  }, [data]);

  const bodyData = useMemo(
    () =>
      data.bodyMeasures
        .slice()
        .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.id - b.id)
        .map((b) => ({ date: shortDate(b.localDate), weight: b.weightKg })),
    [data],
  );

  const weekStart = shiftDate(today, -6);
  const weekCount = doneEntries.filter((e) => e.localDate >= weekStart).length;
  const last7Daily = Array.from({ length: 7 }, (_, i) => {
    const date = shiftDate(today, i - 6);
    const count = DAILY_ITEMS.filter((item) =>
      data.dailyMarks.some((m) => m.localDate === date && m.item === item.key && m.done),
    ).length;
    return { date, count };
  });

  return (
    <section className="pt-5" aria-label="振り返り">
      <h2 className="font-display text-2xl font-black">振り返り</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        重さと回数の進歩と、コンディションの流れを並べて見る。
      </p>

      <div className="mt-4 grid grid-cols-3 gap-2.5">
        <StatCard label="継続" value={`${streak}日`} accent />
        <StatCard label="直近7日の運動" value={`${weekCount}回`} />
        <StatCard label="これまでの運動" value={`${doneEntries.length}回`} />
      </div>

      <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4">
        <h3 className="font-display text-base font-black">日常の意識・直近7日</h3>
        <div className="mt-3 flex items-end justify-between gap-2">
          {last7Daily.map(({ date, count }) => (
            <div key={date} className="flex flex-1 flex-col items-center gap-1.5">
              <span className="text-xs font-black text-[var(--accent)]">{count}</span>
              <div className="flex h-20 w-full max-w-9 items-end rounded-lg bg-[var(--surface-2)]">
                <div
                  className="w-full rounded-lg bg-[var(--accent)] transition-all"
                  style={{ height: `${(count / 6) * 100}%` }}
                />
              </div>
              <span className="text-[11px] font-bold text-[var(--dim)]">{shortDate(date)}</span>
            </div>
          ))}
        </div>
      </div>

      {exerciseNames.length === 0 ? (
        <p className="mt-6 rounded-[var(--radius)] bg-[var(--surface)] px-5 py-10 text-center text-sm leading-relaxed text-[var(--dim)]">
          運動を仕上げまで記録すると、ここに進歩グラフが出るよ。
          <br />
          まずは今日のコンディションから。
        </p>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="グラフの種目">
            {exerciseNames.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={exercise === name}
                onClick={() => setSelected(name)}
                className={`min-h-12 rounded-full px-4 py-2.5 font-bold ${
                  exercise === name
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "bg-[var(--surface)]"
                }`}
              >
                {name}
              </button>
            ))}
          </div>

          <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4">
            <h3 className="font-display text-base font-black">
              {exercise}の進歩
              <span className="ml-2 text-sm text-[var(--dim)]">{progressData.length}回分</span>
            </h3>
            <div className="mt-2 h-56" aria-label={`${exercise}の重量と回数のグラフ`}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={progressData} syncId="progress-sync" margin={{ top: 8, right: 4, bottom: 0, left: -14 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: "var(--dim)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="reps" tick={{ fill: "var(--dim)", fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <YAxis yAxisId="weight" orientation="right" tick={{ fill: "var(--dim)", fontSize: 11 }} axisLine={false} tickLine={false} domain={["auto", "auto"]} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12, fontWeight: 700 }} />
                  <Bar yAxisId="reps" dataKey="reps" name="回数（1セット）" fill="var(--accent)" fillOpacity={0.35} stroke="var(--accent)" strokeWidth={1.5} radius={[6, 6, 0, 0]} maxBarSize={40} />
                  <Line yAxisId="weight" type="monotone" dataKey="weight" name="重量kg" stroke="var(--amber)" strokeWidth={3} dot={{ r: 4, fill: "var(--amber)" }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}

      <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4">
        <h3 className="font-display text-base font-black">コンディションの推移</h3>
        {conditionData.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            コンディションを押すと、ここに流れが出るよ。
          </p>
        ) : (
          <div className="mt-2 h-44" aria-label="コンディション推移のグラフ">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={conditionData} syncId="progress-sync" margin={{ top: 8, right: 16, bottom: 0, left: -14 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: "var(--dim)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                  domain={[1, 5]}
                  ticks={[1, 2, 3, 4, 5]}
                  tickFormatter={(value: number) => conditionLabel(value)}
                  tick={{ fill: "var(--dim)", fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={64}
                />
                <Tooltip
                  contentStyle={chartTooltipStyle}
                  formatter={(value) => [conditionLabel(Number(value)), "コンディション"]}
                />
                <Line type="monotone" dataKey="value" name="コンディション" stroke="var(--amber)" strokeWidth={3} dot={{ r: 4, fill: "var(--amber)" }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-1 text-xs font-bold text-[var(--dim)]">
          上下のグラフは同じ日付で連動するよ。重さが伸びた日の調子も一緒に見てみよう。
        </p>
      </div>

      {bodyData.length > 0 && (
        <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4">
          <h3 className="font-display text-base font-black">体重の推移</h3>
          <div className="mt-2 h-44" aria-label="体重推移のグラフ">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={bodyData} margin={{ top: 8, right: 16, bottom: 0, left: -14 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: "var(--dim)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis domain={["auto", "auto"]} tick={{ fill: "var(--dim)", fontSize: 11 }} axisLine={false} tickLine={false} unit="kg" width={56} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(value) => [`${value}kg`, "体重"]} />
                <Line type="monotone" dataKey="weight" name="体重kg" stroke="var(--accent)" strokeWidth={3} dot={{ r: 4, fill: "var(--accent)" }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </section>
  );
}

function StatCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div
      className={`rounded-[var(--radius)] p-4 text-center ${
        accent ? "bg-[var(--amber-soft)]" : "bg-[var(--surface)]"
      }`}
    >
      <p
        className={`font-display text-3xl font-black leading-none ${
          accent ? "text-[var(--amber)]" : ""
        }`}
      >
        {value}
      </p>
      <p className="mt-1.5 text-xs font-bold text-[var(--dim)]">{label}</p>
    </div>
  );
}

function SettingsPanel({
  data,
  onNotice,
}: {
  data: State;
  onNotice: (message: string) => void;
}) {
  const initial = data.settings;
  const queryClient = useQueryClient();
  const [mode, setMode] = useState(initial.reminderMode);
  const [time, setTime] = useState(initial.reminderTime);
  const [timeDaily, setTimeDaily] = useState(initial.reminderTimeDaily);
  const [timeGym, setTimeGym] = useState(initial.reminderTimeGym);
  const [timeHome, setTimeHome] = useState(initial.reminderTimeHome);
  const [ageInput, setAgeInput] = useState(
    initial.ageYears != null ? String(initial.ageYears) : "",
  );
  const [weightDays, setWeightDays] = useState<number | null>(
    initial.weightReminderDays,
  );
  const [heightDays, setHeightDays] = useState<number | null>(
    initial.heightReminderDays,
  );
  const [settingsError, setSettingsError] = useState("");

  const save = useMutation({
    mutationFn: (ageYears: number | null) =>
      api.updateSettings({
        reminderMode: mode,
        reminderTime: time,
        reminderTimeDaily: timeDaily,
        reminderTimeGym: timeGym,
        reminderTimeHome: timeHome,
        ageYears,
        weightReminderDays: weightDays,
        heightReminderDays: heightDays,
      }),
    onSuccess: () => {
      setSettingsError("");
      onNotice("設定を保存したよ。");
    },
    onError: () => setSettingsError("保存できませんでした。入力を確認してね。"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  const submitSettings = () => {
    const trimmed = ageInput.trim();
    if (!trimmed) {
      save.mutate(null);
      return;
    }
    const ageYears = Number(trimmed);
    if (!Number.isInteger(ageYears) || ageYears < 1 || ageYears > 120) {
      setSettingsError("年齢は1〜120の整数で入力してね。空欄なら未入力になるよ。");
      return;
    }
    save.mutate(ageYears);
  };

  const today = todayStr();
  const last = lastMeasureDates(data);
  const weightStatus = measureStatus(last.weight, weightDays, today);
  const heightStatus = measureStatus(last.height, heightDays, today);

  const modes = [
    { key: "none", label: "なし", note: "自分のペースで" },
    { key: "daily", label: "1日1回", note: "決めた時刻に、今日の記録を促す" },
    { key: "scene", label: "場面別", note: "日常・ジム・家、それぞれの時刻に" },
  ] as const;

  return (
    <section className="pt-5" aria-label="設定">
      <h2 className="font-display text-2xl font-black">設定</h2>

      <h3 className="font-display mt-6 text-lg font-black">プロフィール</h3>
      <label className="mt-3 flex min-h-16 items-center justify-between gap-3 rounded-[var(--radius)] bg-[var(--surface)] px-5">
        <span className="font-bold">
          年齢
          <span className="ml-1.5 text-xs font-bold text-[var(--dim)]">任意</span>
        </span>
        <span className="flex items-center gap-1">
          <input
            {...FIELDS.updateSettings.ageYears}
            aria-label="年齢（任意）"
            inputMode="numeric"
            placeholder="未入力"
            value={ageInput}
            onChange={(event) => setAgeInput(event.target.value)}
            className="font-display w-24 bg-transparent text-right text-2xl font-black outline-none placeholder:text-base placeholder:text-[var(--dim)]"
          />
          <span className="font-bold text-[var(--dim)]">歳</span>
        </span>
      </label>
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        年齢は入れなくても大丈夫。入れておくと、AIアドバイスなどで年齢も考慮されるよ。
        入れなければ、年齢は考慮されない。
      </p>

      <h3 className="font-display mt-8 text-lg font-black">リマインダー</h3>
      <div className="mt-3 space-y-2.5" role="radiogroup" aria-label="リマインダーの頻度">
        {modes.map(({ key, label, note }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={mode === key}
            onClick={() => setMode(key)}
            className={`flex min-h-16 w-full items-center justify-between rounded-[var(--radius)] px-5 text-left ${
              mode === key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"
            }`}
          >
            <span>
              <span className="font-display block text-lg font-black leading-tight">{label}</span>
              <span className={`text-sm font-bold ${mode === key ? "" : "text-[var(--dim)]"}`}>
                {note}
              </span>
            </span>
            {mode === key && <Check size={24} strokeWidth={3} aria-hidden />}
          </button>
        ))}
      </div>

      {mode === "daily" && (
        <TimeField label="知らせる時刻" value={time} onChange={setTime} />
      )}
      {mode === "scene" && (
        <>
          <TimeField label="日常の意識の時刻" value={timeDaily} onChange={setTimeDaily} />
          <TimeField label="ジムの時刻" value={timeGym} onChange={setTimeGym} />
          <TimeField label="家の時刻" value={timeHome} onChange={setTimeHome} />
        </>
      )}

      <h3 className="font-display mt-8 text-lg font-black">体重・身長の計測リマインド</h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        期限が来たら、「今日」の画面で知らせるよ。頻度は選べて、オフにもできる。
      </p>
      <MeasureFrequencyField
        label="体重を測る頻度"
        value={weightDays}
        onChange={setWeightDays}
        status={weightStatus}
      />
      <MeasureFrequencyField
        label="身長を測る頻度"
        value={heightDays}
        onChange={setHeightDays}
        status={heightStatus}
      />

      <button
        type="button"
        disabled={save.isPending}
        onClick={submitSettings}
        className="font-display mt-6 min-h-16 w-full rounded-full bg-[var(--accent)] text-xl font-black text-[var(--on-accent)] disabled:opacity-50"
      >
        設定を保存する
      </button>
      {settingsError && (
        <p role="alert" className="mt-2 text-sm font-bold text-[var(--danger)]">
          {settingsError}
        </p>
      )}
      <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
        リマインダーも計測のお知らせも、いまはこの画面を開いたときに知らせる形だよ。
        スマホへのプッシュ通知は、まだ付けていない。
      </p>

      <DataTransferPanel data={data} onNotice={onNotice} />

      <div className="mt-8 rounded-[var(--radius)] bg-[var(--surface)] p-5">
        <h3 className="font-display text-lg font-black">この記録について</h3>
        <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[var(--dim)]">
          <li>・記録はプライベート既定。このSpaceの中だけに保存される。</li>
          <li>・食事は意識だけ。カロリー計算はしない。</li>
          <li>・価値観は「強くなって、長く健康でいること」。</li>
        </ul>
      </div>
    </section>
  );
}

type PendingImport = { data: ImportData; exportedAt: string | null };

function parseImportText(
  text: string,
): { pending: PendingImport } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "JSONとして読み取れなかったよ。ファイルの中身をそのまま貼ってね。" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { error: "記録データの形になっていないよ。エクスポートしたJSONを使ってね。" };
  }
  const root = parsed as Record<string, unknown>;
  if (root.app != null && root.app !== "exercise-management") {
    return { error: "このアプリのエクスポートデータではないみたい。" };
  }
  if (typeof root.version === "number" && root.version > 1) {
    return { error: "新しい形式のデータだよ。アプリを更新してから読み込んでね。" };
  }
  const candidate =
    typeof root.data === "object" && root.data !== null
      ? (root.data as Record<string, unknown>)
      : root;
  const lists = ["entries", "conditions", "dailyMarks", "bodyMeasures"] as const;
  const data: Record<string, unknown> = {};
  for (const key of lists) {
    const value = candidate[key];
    if (value == null) {
      data[key] = [];
    } else if (Array.isArray(value)) {
      data[key] = value;
    } else {
      return { error: "記録データの形が合わないよ。エクスポートしたJSONを使ってね。" };
    }
  }
  data.settings =
    typeof candidate.settings === "object" && candidate.settings !== null
      ? candidate.settings
      : null;
  const total = lists.reduce(
    (sum, key) => sum + (data[key] as unknown[]).length,
    0,
  );
  if (total === 0 && data.settings == null) {
    return { error: "読み込む記録が入っていないよ。" };
  }
  return {
    pending: {
      data: data as unknown as ImportData,
      exportedAt: typeof root.exportedAt === "string" ? root.exportedAt : null,
    },
  };
}

function countSummary(counts: {
  entries: number;
  conditions: number;
  dailyMarks: number;
  bodyMeasures: number;
}): string {
  return `運動${counts.entries}件・コンディション${counts.conditions}件・日常の意識${counts.dailyMarks}件・体重${counts.bodyMeasures}件`;
}

function DataTransferPanel({
  data,
  onNotice,
}: {
  data: State;
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importText, setImportText] = useState("");
  const [fileName, setFileName] = useState("");
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [exportText, setExportText] = useState("");

  const currentCounts = {
    entries: data.entries.length,
    conditions: data.conditions.length,
    dailyMarks: data.dailyMarks.length,
    bodyMeasures: data.bodyMeasures.length,
  };

  const exportData = useMutation({
    mutationFn: async (kind: "download" | "copy") => {
      const payload = await api.exportData({});
      const text = JSON.stringify(payload, null, 2);
      if (kind === "download") {
        const blob = new Blob([text], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `exercise-management-${todayStr()}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        return "download" as const;
      }
      try {
        await navigator.clipboard.writeText(text);
        return "copy" as const;
      } catch {
        setExportText(text);
        return "fallback" as const;
      }
    },
    onSuccess: (kind) => {
      setError("");
      const message =
        kind === "download"
          ? "記録データをJSONファイルで保存したよ。"
          : kind === "copy"
            ? "記録データをコピーしたよ。"
            : "自動でコピーできなかったので、下に表示したよ。長押しでコピーしてね。";
      setResult(message);
      onNotice(message);
    },
    onError: () => setError("エクスポートできませんでした。もう一度試してね。"),
  });

  const importData = useMutation({
    mutationFn: (args: { mode: "merge" | "replace"; data: ImportData }) =>
      api.importData(args),
    onSuccess: (result) => {
      const skippedTotal =
        result.skipped.entries +
        result.skipped.conditions +
        result.skipped.dailyMarks +
        result.skipped.bodyMeasures;
      const message =
        result.mode === "merge"
          ? `インポートしたよ。追加：${countSummary(result.imported)}${skippedTotal > 0 ? `（すでにあった${skippedTotal}件はスキップ）` : ""}。今までの記録はそのままだよ。`
          : `インポートしたよ。記録を置き換えた：${countSummary(result.imported)}${result.settingsApplied ? "。リマインダー設定も戻したよ" : ""}。`;
      setResult(message);
      onNotice(message);
      if (result.mode === "replace") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      setPending(null);
      setImportText("");
      setFileName("");
      setError("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    onError: () =>
      setError(
        "インポートできませんでした。記録の形が合わないみたい。今の記録は変わっていないよ。",
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  const readImportText = (text: string) => {
    setResult("");
    const result = parseImportText(text);
    if ("error" in result) {
      setPending(null);
      setError(result.error);
    } else {
      setPending(result.pending);
      setImportMode("merge");
      setError("");
    }
  };

  const pendingCounts = pending
    ? {
        entries: pending.data.entries.length,
        conditions: pending.data.conditions.length,
        dailyMarks: pending.data.dailyMarks.length,
        bodyMeasures: pending.data.bodyMeasures.length,
      }
    : null;

  return (
    <section aria-label="記録データのエクスポートとインポート" className="mt-10">
      <h3 className="font-display text-lg font-black">記録データ</h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        バックアップや引っ越し用に、全記録をJSONで出し入れできるよ。
        いまの記録は{countSummary(currentCounts)}。
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate("download")}
          className="flex min-h-14 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-3 font-display text-base font-black text-[var(--on-accent)] disabled:opacity-50"
        >
          <Download size={20} aria-hidden />
          JSONファイルで保存
        </button>
        <button
          type="button"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate("copy")}
          className="flex min-h-14 items-center justify-center gap-2 rounded-full bg-[var(--surface)] px-3 font-display text-base font-black disabled:opacity-50"
        >
          <Copy size={20} aria-hidden />
          JSONをコピー
        </button>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        ファイルには全記録が入るよ。置き場所や渡す相手は、自分で選んでね。
      </p>
      {exportText && (
        <textarea
          aria-label="エクスポートしたJSON"
          readOnly
          rows={6}
          value={exportText}
          onFocus={(event) => event.target.select()}
          className="mt-3 w-full rounded-[var(--radius)] bg-[var(--surface)] p-3 font-mono text-xs leading-relaxed outline-none"
        />
      )}

      <h4 className="font-display mt-7 text-base font-black">インポート</h4>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        エクスポートしたJSONファイルを選ぶか、下に貼り付けてね。
        読み込む前に件数を確認できるよ。
      </p>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        aria-label="インポートするJSONファイルを選ぶ"
        className="sr-only"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          setFileName(file.name);
          try {
            const text = await file.text();
            setImportText(text);
            readImportText(text);
          } catch {
            setPending(null);
            setError("ファイルを読めなかったよ。もう一度選んでみてね。");
          }
        }}
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-[var(--surface)] px-3 font-display text-base font-black"
      >
        <Upload size={20} aria-hidden />
        {fileName ? `ファイル：${fileName}` : "JSONファイルを選ぶ"}
      </button>
      <textarea
        aria-label="インポートするJSONを貼り付け"
        placeholder="または、JSONをここに貼り付け"
        rows={5}
        value={importText}
        onChange={(event) => {
          setImportText(event.target.value);
          setPending(null);
        }}
        className="mt-2.5 w-full rounded-[var(--radius)] bg-[var(--surface)] p-3 font-mono text-xs leading-relaxed outline-none placeholder:font-sans placeholder:text-sm placeholder:text-[var(--dim)]"
      />
      <button
        type="button"
        disabled={!importText.trim()}
        onClick={() => readImportText(importText)}
        className="mt-2.5 min-h-14 w-full rounded-full bg-[var(--surface-2)] font-display text-base font-black disabled:opacity-40"
      >
        読み込んで確認する
      </button>

      {error && (
        <p role="alert" className="mt-3 text-sm font-bold leading-relaxed text-[var(--danger)]">
          {error}
        </p>
      )}
      {result && (
        <p
          role="status"
          className="mt-3 rounded-[var(--radius)] bg-[var(--surface-2)] px-4 py-3 text-sm font-bold leading-relaxed"
        >
          {result}
        </p>
      )}

      {pending && pendingCounts && (
        <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4">
          <h5 className="font-display text-base font-black">読み込む内容の確認</h5>
          <p className="mt-1.5 text-sm leading-relaxed">
            {countSummary(pendingCounts)}
            {pending.data.settings != null && "・リマインダー設定つき"}
          </p>
          {pending.exportedAt && !Number.isNaN(Date.parse(pending.exportedAt)) && (
            <p className="mt-0.5 text-xs font-bold text-[var(--dim)]">
              エクスポート日時：
              {new Date(pending.exportedAt).toLocaleString("ja-JP")}
            </p>
          )}
          <p className="mt-0.5 text-xs font-bold text-[var(--dim)]">
            いまの記録：{countSummary(currentCounts)}
          </p>

          <div className="mt-3 space-y-2.5" role="radiogroup" aria-label="インポートの方法">
            <button
              type="button"
              role="radio"
              aria-checked={importMode === "merge"}
              onClick={() => setImportMode("merge")}
              className={`flex min-h-16 w-full items-center justify-between rounded-[var(--radius)] px-4 text-left ${
                importMode === "merge"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface-2)]"
              }`}
            >
              <span>
                <span className="font-display block text-base font-black leading-tight">
                  追加する（おすすめ）
                </span>
                <span
                  className={`text-sm font-bold ${importMode === "merge" ? "" : "text-[var(--dim)]"}`}
                >
                  今の記録はそのまま。同じ記録は重複しないようスキップ
                </span>
              </span>
              {importMode === "merge" && <Check size={22} strokeWidth={3} aria-hidden />}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={importMode === "replace"}
              onClick={() => setImportMode("replace")}
              className={`flex min-h-16 w-full items-center justify-between rounded-[var(--radius)] px-4 text-left ${
                importMode === "replace"
                  ? "bg-[var(--danger)] text-white"
                  : "bg-[var(--surface-2)]"
              }`}
            >
              <span>
                <span className="font-display block text-base font-black leading-tight">
                  置き換える
                </span>
                <span
                  className={`text-sm font-bold ${importMode === "replace" ? "" : "text-[var(--dim)]"}`}
                >
                  今の記録を全部消して、この内容にする
                </span>
              </span>
              {importMode === "replace" && <Check size={22} strokeWidth={3} aria-hidden />}
            </button>
          </div>

          {importMode === "replace" && (
            <p className="mt-3 rounded-[var(--radius)] bg-[var(--amber-soft)] px-4 py-3 text-sm font-bold leading-relaxed text-[var(--amber)]">
              今の記録（{countSummary(currentCounts)}）は消えて、元に戻せないよ。
              先に上の「JSONファイルで保存」でバックアップしておくと安心。
            </p>
          )}

          <div className="mt-4 flex gap-2.5">
            <button
              type="button"
              disabled={importData.isPending}
              onClick={() =>
                importData.mutate({ mode: importMode, data: pending.data })
              }
              className={`font-display min-h-14 flex-1 rounded-full text-base font-black disabled:opacity-50 ${
                importMode === "replace"
                  ? "bg-[var(--danger)] text-white"
                  : "bg-[var(--accent)] text-[var(--on-accent)]"
              }`}
            >
              {importMode === "replace" ? "置き換えてインポート" : "追加でインポート"}
            </button>
            <button
              type="button"
              disabled={importData.isPending}
              onClick={() => setPending(null)}
              className="min-h-14 shrink-0 rounded-full bg-[var(--surface-2)] px-5 font-bold disabled:opacity-50"
            >
              やめる
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function MeasureFrequencyField({
  label,
  value,
  onChange,
  status,
}: {
  label: string;
  value: number | null;
  onChange: (days: number | null) => void;
  status: MeasureStatus;
}) {
  const statusText =
    value == null
      ? "お知らせしない"
      : status.lastDate == null
        ? "まだ記録がないよ。次に開いたときから知らせる"
        : status.due
          ? `前回 ${formatDateJa(status.lastDate)}・期限が来てるよ`
          : `前回 ${formatDateJa(status.lastDate)}・次回 ${status.nextDate ? formatDateJa(status.nextDate) : ""}`;
  return (
    <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4">
      <p className="font-bold">{label}</p>
      <div className="mt-2.5 flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {MEASURE_FREQUENCIES.map(({ days, label: optionLabel }) => (
          <button
            key={optionLabel}
            type="button"
            role="radio"
            aria-checked={value === days}
            aria-label={`${label}：${optionLabel}`}
            onClick={() => onChange(days)}
            className={`min-h-12 rounded-full px-4 py-2.5 font-bold ${
              value === days
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--surface-2)] text-[var(--dim)]"
            }`}
          >
            {optionLabel}
          </button>
        ))}
      </div>
      <p
        className={`mt-2.5 text-xs font-bold ${
          status.due && value != null ? "text-[var(--amber)]" : "text-[var(--dim)]"
        }`}
      >
        {statusText}
      </p>
    </div>
  );
}

function TimeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="mt-3 flex min-h-16 items-center justify-between rounded-[var(--radius)] bg-[var(--surface)] px-5">
      <span className="font-bold">{label}</span>
      <input
        type="time"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="font-display bg-transparent text-2xl font-black outline-none"
      />
    </label>
  );
}
