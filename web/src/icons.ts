import { AlarmClock, ArrowLeft, Bell, BellOff, BookOpen, CalendarDays, ChartNoAxesColumn,
  Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, CircleHelp, Clock3, Cloud, CloudCheck,
  CloudOff, CloudSync, Coffee, Download, Ellipsis, Eye, FileMusic, Flag, Expand, Focus, Headphones, History,
  Hourglass, Info, Keyboard, Leaf, Lightbulb, Maximize, Minimize, Monitor, Moon, Music2, Pause, Pencil,
  Play, Plus, RefreshCw, RotateCcw, Settings2, Settings, ShieldCheck, SkipForward, SlidersHorizontal, Sparkles,
  Square, Sun, Sunrise, Target, Timer, Trash2, Upload, Volume1, Volume2, VolumeX, X, Zap, LockKeyhole,
  ArrowDownToLine, TriangleAlert, Archive, CalendarCheck, ChartColumn, CirclePlus, Wind, PictureInPicture2 } from 'lucide'
const icons = { AlarmClock, ArrowLeft, Bell, BellOff, BookOpen, CalendarDays, ChartNoAxesColumn,
  Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, CircleHelp, Clock3, Cloud, CloudCheck,
  CloudOff, CloudSync, Coffee, Download, Ellipsis, Eye, FileMusic, Flag, Expand, Focus, Headphones, History,
  Hourglass, Info, Keyboard, Leaf, Lightbulb, Maximize, Minimize, Monitor, Moon, Music2, Pause, Pencil,
  Play, Plus, RefreshCw, RotateCcw, Settings2, Settings, ShieldCheck, SkipForward, SlidersHorizontal, Sparkles,
  Square, Sun, Sunrise, Target, Timer, Trash2, Upload, Volume1, Volume2, VolumeX, X, Zap, LockKeyhole,
  ArrowDownToLine, TriangleAlert, Archive, CalendarCheck, ChartColumn, CirclePlus, Wind, PictureInPicture2 }
export type Icon = keyof typeof icons
export function icon(name: Icon, size = 20) {
  const fill = ['Play', 'Pause', 'Square', 'SkipForward'].includes(name) ? 'currentColor' : 'none'
  return `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" width="${size}" height="${size}"
    stroke="currentColor" fill="${fill}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${
      icons[name].map(([tag, attrs]) => '<' + tag + ' ' + Object.entries(attrs)
        .map(([k, v]) => `${k}="${v}"`).join(' ') + '/>').join('')}</svg>`
}
export function esc(text: unknown) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}
export const btn = (action: string, label: string, glyph: Icon, cls = 'icon-btn', value = '') =>
  `<button type="button" data-a="${action}" data-val="${esc(value)}" class="${cls}" title="${esc(label)}"
    aria-label="${esc(label)}">${icon(glyph)}</button>`
