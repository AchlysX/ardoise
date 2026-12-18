/* Ephemeral UI state (not synced). */
import { LS } from '../util.js';

export const NAV = [
  { id: 'inbox', label: 'Inbox', icon: 'inbox' },
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'upcoming', label: 'Upcoming', icon: 'upcoming' },
  { id: 'calendar', label: 'Calendar', icon: 'month' },
  { id: 'notes', label: 'Notes', icon: 'notes' },
  { id: 'someday', label: 'Someday', icon: 'someday' },
  { id: 'archive', label: 'Archive', icon: 'archive' },
  { id: 'timer', label: 'Timer', icon: 'timer' },
];

export const ui = {
  view: LS.get('ardoise:view', 'today'),
  sort: LS.get('ardoise:sort', 'date'),
  theme: LS.get('ardoise:theme', 'auto'), // auto | light | dark
  draft: '',        // inline "add a task" text
  search: '',       // archive search
  archiveArea: '',  // archive area filter
  calMode: LS.get('ardoise:calMode', 'month'), // month | week
  calDay: null,     // selected day in the calendar (YYYY-MM-DD), null = today
  calMonth: null,   // first day of the month shown
  noteSearch: '',   // notes list search
  focusNote: null,  // note id whose title gets focus once mounted
  focusNoteEnd: null,
  focusMin: 25,
  focusTask: '',
  logged: null,     // last finished timer session, shown once
  sheet: null,      // { mode:'new'|'edit'|'schedule'|'area'|'project'|'settings'|'more', id?, draft?, cal? }
};
