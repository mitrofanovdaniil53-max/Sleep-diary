// Разбор времени из экспорта Apple Health: 'YYYY-MM-DD HH:MM:SS +HHMM'.
export function parseAppleTime(str) {
  if (typeof str !== 'string') return null;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/);
  if (!m) return null;
  const [, yText, moText, dText, hText, miText, sText, sign, ohText, omText] = m;
  const year=Number(yText), month=Number(moText), day=Number(dText);
  const hour=Number(hText), minute=Number(miText), second=Number(sText);
  const offsetHour=Number(ohText), offsetMinute=Number(omText);
  if (year < 1 || month < 1 || month > 12) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > days[month - 1]) return null;
  const offsetMin = (sign === '-' ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  const localAsUtc = new Date(0);
  localAsUtc.setUTCFullYear(year, month - 1, day);
  localAsUtc.setUTCHours(hour, minute, second, 0);
  const ms = localAsUtc.getTime() - offsetMin * 60000;
  if (!Number.isFinite(ms)) return null;
  return { ms, offsetMin };
}
