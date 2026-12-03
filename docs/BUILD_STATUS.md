# Build status (branch `final-site`)

Resume point for long builds. Status: TODO, IN PROGRESS, DONE (committed + tested).
Hard rules: routing policy, Privacy Shield, AI Logic setup, App Check, Remote Config keys,
Firestore rules and LICENSE unchanged; every AI call goes through the existing router;
study data local only; faithfulness check on every AI fact; no push/merge/deploy.

## Already built before this branch (main @ 570ffa0)
Study sheet + Verify + map-reduce, quiz + "Why not?", diagrams, flashcards (SRS + Anki), planner (.ics),
weak spots, Explain this, cheat sheet, glossary, Pomodoro, practice problems, student self-test group.

## Phase 1: Tier 1
| # | Feature | Status |
|---|---|---|
| 1 | Courses: group notes, syllabus to topic checklist, coverage | DONE |
| 2 | Readiness dashboard: mastery, explainable score, heatmap, weak topics, next steps | DONE |
| 3 | Mock exam: timed, sectioned, mark scheme, partial credit, breakdown, retry | DONE |
| 4 | Chat with all my notes: local retrieval, cited sentences, "not in your notes" | DONE |
| 5 | Feynman mode | DONE |
| 6 | Night-before mode | DONE |
| 7 | PDF and slide import (worker, progress, preview, page selection, split) | DONE |

## Phase 2: design system
| Item | Status |
|---|---|
| Tokens in one place, bundled mono font, size-matched fallbacks | DONE |
| Dark theme "Midnight Violet" for every component | DONE (app shell, study, palette, Insights, modals, diagrams; website sections get a final pass in Phase 3) |
| Theme toggle (System/Light/Dark), no-flash script shared by / and /app/, palette action, shortcut | DONE |

## Phase 3: website
| Section | Status |
|---|---|
| Nav: 4 links + theme toggle + Try the app | DONE |
| Hero with tilting product mockup | DONE |
| Router demo (simulation, mirrors real rules) | DONE |
| Six-card story section | DONE |
| Offline / benchmark / privacy refresh | DONE |
| Bento grid | DONE |
| Comparison table | DONE |
| FAQ | DONE |
| Under the hood + architecture diagram | DONE |
| Final CTA, footer, 404 | DONE |
| SEO: canonical, OG/Twitter, OG image, favicon set, sitemap, robots, JSON-LD | DONE |

## Phase 4: Tier 2 + home
| # | Feature | Status |
|---|---|---|
| 8 | Code tracer | DONE |
| 9 | Worked solutions with hint ladder | DONE |
| 10 | Viva mode | DONE |
| 11 | Cloze cards + blurting | DONE |
| 12 | Messy notes cleanup (Cornell, diff, Undo) | DONE |
| 13 | "I have N minutes" session builder | DONE |
| 14 | Mnemonics and analogies | DONE |
| 15 | Image to notes (on-device only) | DONE (on-device only; disabled with an explanation where Gemini Nano image input is unavailable) |
| - | Student home view | DONE |

## Phase 5: Tier 3
| # | Feature | Status |
|---|---|---|
| 16 | Voice lecture notes (on-device recognition only) | DONE (on-device only; off with an explanation where processLocally recognition is unavailable) |
| 17 | Essay coach, outline builder, rubric check, reference formatter | DONE |
| 18 | Study pack file export/import, peer quiz link | DONE |
| 19 | Focus mode: Pomodoro, ambient sound, XP, streaks, daily goals | DONE |
| 20 | Accessibility pack | DONE |
| 21 | Exports: Markdown, PDF, Anki, Quizlet, .ics | DONE |

## Phase 6: finish
| Item | Status |
|---|---|
| Command palette for every tool | DONE |
| README, screenshots in both themes | DONE |
| Lighthouse both themes, final test + build | DONE (desktop 100/100/100/100 both themes; mobile 99/100/100/100; CLS <= 0.003; 287 tests; build clean) |
