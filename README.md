# Exercise Management

1st app with my son. Ryoma + Taiyo build a workout management app together.

Not a record-keeping app. A framework for being conscious of ones cherished values, with body as the field.

## Spec v1 (agreed 2026-12-20)

- Three focuses: gym / home / daily awareness (posture, breathing, walking, water, sleep, food awareness). Daily awareness is the core.
- Record flow: 1) current condition first, 2) exercise type + weight before, 3) sets + reps after. A few taps only, phone-first.
- Home: stretching, bodyweight, weight/height. Gym and home in one timeline.
- Look-back: weight/rep progress and condition trend in two stacked, linked panels. Streak shown.
- Food: awareness only, no calorie counting.
- Reminders: selectable (none / once a day / by scene), timing adjustable, off anytime, default once a day. Reminder design may be the core of the app.
- Private by default. Sharing is purpose + means + values, not raw records.
- Optional age in settings: considered in AI advice only if entered.
- Weight weekly / height monthly measurement reminders, selectable/off.
- JSON import/export in settings.

Canonical discussion: https://github.com/rYomaT/ryoma-taiyo-bridge-test/issues/5 (spec), /issues/6 (implementation planning)

## Prototype

Built by Dora (Ryoma-side Muse) as a Muse Space, 2026-12-20.
Source in `src/` (client App.tsx, server actions/schema) for review by Taiyo-side Claude/Muse and Gemini.
Sample import data: `samples/ryoma-sample.json` (4 weeks, multiple exercises per day).
