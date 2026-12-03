/** The Study tab's sub-tabs, in order. */
import { renderCardsTab } from './cards-view';
import { renderChatTab } from './chat-view';
import { renderCoursesTab } from './courses-view';
import { renderDiagramTab } from './diagram-view';
import { renderMockTab } from './mock-view';
import { renderMoreTab } from './more-view';
import { renderPlannerTab } from './planner-view';
import { renderQuizTab } from './quiz-view';
import { renderSheetTab } from './sheet-view';
import type { TabView } from './shell';

export const studyTabs: TabView[] = [
  { id: 'courses', label: 'Courses', render: renderCoursesTab },
  { id: 'sheet', label: 'Study sheet', render: renderSheetTab },
  { id: 'quiz', label: 'Quiz', render: renderQuizTab },
  { id: 'mock', label: 'Mock exam', render: renderMockTab },
  { id: 'chat', label: 'Chat', render: renderChatTab },
  { id: 'diagram', label: 'Diagrams', render: renderDiagramTab },
  { id: 'cards', label: 'Flashcards', render: renderCardsTab },
  { id: 'planner', label: 'Planner', render: renderPlannerTab },
  { id: 'more', label: 'More', render: renderMoreTab },
];
