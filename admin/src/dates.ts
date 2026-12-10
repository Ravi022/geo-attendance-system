export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;
export const daysIn = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();
export const dow = (y: number, m0: number, d: number) => (new Date(y, m0, d).getDay() + 6) % 7; // Mon = 0
export const isWeekend = (y: number, m0: number, d: number) => dow(y, m0, d) >= 5;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
