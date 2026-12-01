/** The Study tab's sub-tabs, in order. */
import { renderQuizTab } from './quiz-view';
import { renderSheetTab } from './sheet-view';
import type { TabView } from './shell';

export const studyTabs: TabView[] = [
  { id: 'sheet', label: 'Study sheet', render: renderSheetTab },
  { id: 'quiz', label: 'Quiz', render: renderQuizTab },
];
