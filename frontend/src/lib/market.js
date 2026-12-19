// NSE/BSE trading hours (Mon–Fri, 9:15 AM – 3:30 PM IST), worked out in the
// browser so the top-bar pill needs no backend change. Exchange holidays are
// not known here, so on a holiday it can say "open" while prices stay still.
export function indianMarketStatus(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now).map(p => [p.type, p.value]))
  const mins = Number(parts.hour) * 60 + Number(parts.minute)
  const weekday = !["Sat", "Sun"].includes(parts.weekday)
  const open = 9 * 60 + 15, close = 15 * 60 + 30
  const is_open = weekday && mins >= open && mins <= close
  const note = !weekday ? "NSE/BSE closed for the weekend"
    : mins < open ? "NSE/BSE opens at 9:15 AM IST"
    : mins > close ? "NSE/BSE closed at 3:30 PM IST"
    : "NSE/BSE open, 9:15 AM – 3:30 PM IST"
  return { is_open, market: "NSE/BSE", note }
}
