import { parseDate } from './domain'
export function reminderICS(date: string, time: string): string {
  parseDate(date)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('请输入有效提醒时间')
  const stamp = `${date.replaceAll('-', '')}T${time.replace(':', '')}00`
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GrowUp//Family Growth//ZH', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${crypto.randomUUID()}@growup.local`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`, `DTSTART:${stamp}`, 'DURATION:PT15M', 'RRULE:FREQ=MONTHLY;COUNT=12', 'SUMMARY:佐佐佑佑长高记 · 每月测量与备份', 'DESCRIPTION:同设备、同时段测量三次，保存后导出并验证加密备份。', 'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:准备测量与备份', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
}
