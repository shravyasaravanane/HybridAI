/** The Study tab's sub-tabs, in order. Opening a tab is remembered for "Continue" on Home. */
import { renderCardsTab } from './cards-view';
import { renderChatTab } from './chat-view';
import { renderCoursesTab } from './courses-view';
import { renderDiagramTab } from './diagram-view';
import { renderHomeTab, rememberTab } from './home-view';
import { renderMockTab } from './mock-view';
import { renderMoreTab } from './more-view';
import { renderPlannerTab } from './planner-view';
import { renderQuizTab } from './quiz-view';
import { renderSheetTab } from './sheet-view';
import type { StudyCtx, TabView } from './shell';

const remember = (view: TabView): TabView => ({
  ...view,
  render: (ctx: StudyCtx) => {
    rememberTab(view.id, ctx.note()?.title ?? '');
    return view.render(ctx);
  },
});

export const studyTabs: TabView[] = [
  { id: 'home', label: 'Home', render: renderHomeTab },
  ...[
    { id: 'courses', label: 'Courses', render: renderCoursesTab },
    { id: 'sheet', label: 'Study sheet', render: renderSheetTab },
    { id: 'quiz', label: 'Quiz', render: renderQuizTab },
    { id: 'mock', label: 'Mock exam', render: renderMockTab },
    { id: 'chat', label: 'Chat', render: renderChatTab },
    { id: 'diagram', label: 'Diagrams', render: renderDiagramTab },
    { id: 'cards', label: 'Flashcards', render: renderCardsTab },
    { id: 'planner', label: 'Planner', render: renderPlannerTab },
    { id: 'more', label: 'More', render: renderMoreTab },
  ].map((v) => remember(v as TabView)),
];
