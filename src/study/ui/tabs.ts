/** The Study tab's sub-tabs, in order. */
import { renderSheetTab } from './sheet-view';
import type { TabView } from './shell';

export const studyTabs: TabView[] = [
  { id: 'sheet', label: 'Study sheet', render: renderSheetTab },
];
