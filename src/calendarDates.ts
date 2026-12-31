export function localDate(date = new Date()) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dateAtNoon(date: string) {
  return new Date(`${date}T12:00:00`);
}

export function addDays(date: Date, amount: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + amount);
  return result;
}

function startOfWeek(date: Date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

export function calendarDays(cursor: string, mode: "month" | "week") {
  const date = dateAtNoon(mode === "month" ? `${cursor.slice(0, 7)}-01` : cursor);
  const first = startOfWeek(date);
  return Array.from({ length: mode === "month" ? 42 : 7 }, (_, index) => localDate(addDays(first, index)));
}

export function moveCalendar(cursor: string, mode: "month" | "week", direction: -1 | 1) {
  if (mode === "week") return localDate(addDays(dateAtNoon(cursor), 7 * direction));
  const first = dateAtNoon(`${cursor.slice(0, 7)}-01`);
  first.setMonth(first.getMonth() + direction);
  return localDate(first);
}

export function yearDays(year: string) {
  const first = startOfWeek(dateAtNoon(`${year}-01-01`));
  const last = addDays(startOfWeek(dateAtNoon(`${year}-12-31`)), 6);
  const days: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) days.push(localDate(day));
  return days;
}
