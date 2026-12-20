// Single source of truth for track names, stable ids and colours (browser + server).
export const tracks = [
  { id: 'class-teams', name: 'ממשקי עבודה בין צוותי הכיתות', initial: 80, color: '#3ee0b5' },
  { id: 'special-ed', name: 'מליאות הדרכה למורים בחנ"מ', initial: 70, color: '#4fb3ff' },
  { id: 'general-ed', name: 'מליאות הדרכה למורים בחנ"ר', initial: 50, color: '#9d8cff' },
  { id: 'assistants', name: 'מליאות הדרכה לסייעות', color: '#ff8a5c' },
  { id: 'autism', name: 'הובלת ידע בתחום האוטיזם', color: '#ffc43d' },
  { id: 'management-matya', name: 'איסוף והעברת עדכונים בין הנהלה למתי"א', color: '#ff6fa5' },
  { id: 'teams-management', name: 'איסוף והעברת עדכונים ומידע בין צוותי הכיתות להנהלה', color: '#c77dff' },
  { id: 'inclusion', name: 'הובלת מדיניות שילוב בבית הספר', color: '#5ee06b' },
  { id: 'class-standard', name: 'הטמעת סטנדרט כיתה', color: '#ff5c6c' },
  { id: 'gantt', name: 'הטמעת לוח גאנט כיתות תקשורת', color: '#2fd3e8' },
  { id: 'student-policy', name: 'הובלת מדיניות בהתמודדות מול תלמידים מאתגרים', color: '#ffa53d' },
  { id: 'challenge-support', name: 'סיוע בהתמודדויות מאתגרות מול הורים/ צוותים/ תלמידים', color: '#f774e0' },
  { id: 'holiday-learning', name: 'הובלה וריכוז הפעלת לימודים בחופשה', color: '#b8e04a' },
  { id: 'local-authority', name: 'קשר עם הרשות בנושא תומכות הוראה', color: '#7aa2ff' },
  { id: 'life-domains', name: 'הובלת תכניות לימודים ייחודיות על פי עשרת תחומי החיים', color: '#ffd98a' },
  { id: 'core-curriculum', name: 'הובלה ומעקב אחר תכניות פדגוגיות בתחומי הליבה', color: '#6be3c4' },
  { id: 'initiatives', name: 'הובלת יוזמות ייחודיות', color: '#ff9ec4' },
];

export const reflectionQuestions = [
  'איזו רצועה מתנגנת אצלי חזק מדי ביחס לחשיבות שאני מייחסת לה?',
  'איזו רצועה לא נשמעת, והייתי רוצה שתישמע?',
  'איזו רצועה נוספת משפיעה על המנגינה שלי ולא הופיעה בבנק ההיגדים?',
];

export const customColor = '#e8e1ff';
export const maxOptional = 24; // the whole bank (14) plus up to 10 tracks of their own
export const maxCustom = 10;
export const maxMoves = 3;
export const maxSteps = 8;
export const endpoint = '/api/workshop';

const byId = new Map(tracks.map(track => [track.id, track]));
export const trackInfo = id => byId.get(id);

// Sum of levels above which a mix starts to sound crowded, and the width of the zone until "overloaded".
export const loadStart = 380;
export const loadSpan = 320;
export function loadOf(levels) {
  const total = levels.reduce((sum, level) => sum + level, 0);
  return Math.max(0, Math.min(1, (total - loadStart) / loadSpan));
}
export function loadLevel(load) {
  if (load < 0.15) return 'lo';
  if (load < 0.45) return 'mid';
  if (load < 0.8) return 'hi';
  return 'max';
}
export function loadLabel(load) {
  return { lo: 'מאוזן', mid: 'מלא', hi: 'עמוס', max: 'אי אפשר לשמוע 🙉' }[loadLevel(load)];
}
