import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays, canonicalTimeZone, isValidTimeZone, localToUtc, weekdayOf, zonedParts } from '../src/time'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isValidTimeZone', () => {
  it('accepts IANA names and rejects junk', () => {
    expect(isValidTimeZone('Asia/Manila')).toBe(true)
    expect(isValidTimeZone('Mars/Base')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
  })

  it('rejects non-string input instead of falling back to the host zone', () => {
    expect(isValidTimeZone(undefined as unknown as string)).toBe(false)
    expect(isValidTimeZone(null as unknown as string)).toBe(false)
    expect(isValidTimeZone(8 as unknown as string)).toBe(false)
  })

  it('rejects fixed-offset IDs, which are not IANA names', () => {
    expect(isValidTimeZone('+08:00')).toBe(false)
    expect(isValidTimeZone('-23:59')).toBe(false)
    expect(isValidTimeZone('+0800')).toBe(false)
  })

  it('does not throw and leaves nothing cached for an invalid zone', () => {
    expect(() => isValidTimeZone('Not/AZone')).not.toThrow()
    expect(isValidTimeZone('Not/AZone')).toBe(false)
    // a cached placeholder would make this resolve instead of throw
    expect(() => zonedParts(0, 'Not/AZone')).toThrow(RangeError)
  })

  it('never touches the formatter cache, so client input cannot grow it', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    const tz = 'Asia/Kathmandu' // not used by any other test, so it is cold here
    expect(isValidTimeZone(tz)).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1) // a throwaway formatter
    zonedParts(Date.UTC(2026, 5, 1), tz)
    // had isValidTimeZone cached its formatter, this call would have reused it
    expect(spy).toHaveBeenCalledTimes(2)
    zonedParts(Date.UTC(2026, 5, 2), tz)
    expect(spy).toHaveBeenCalledTimes(2)
  })
})

describe('canonicalTimeZone', () => {
  it('returns the canonical spelling whatever the letter case', () => {
    expect(canonicalTimeZone('Asia/Manila')).toBe('Asia/Manila')
    expect(canonicalTimeZone('asia/manila')).toBe('Asia/Manila')
    expect(canonicalTimeZone('ASIA/MANILA')).toBe('Asia/Manila')
    // every spelling of a zone maps to one name, whatever the engine calls it
    const reference = canonicalTimeZone('America/Argentina/Buenos_Aires')
    expect(reference).not.toBeNull()
    expect(canonicalTimeZone('america/argentina/buenos_aires')).toBe(reference)
    expect(canonicalTimeZone('AMERICA/ARGENTINA/BUENOS_AIRES')).toBe(reference)
    expect(canonicalTimeZone('aMeRiCa/ArGeNtInA/bUeNoS_aIrEs')).toBe(reference)
  })

  it('accepts aliases and names that engines canonicalise differently', () => {
    // V8 resolves Asia/Kolkata to Asia/Calcutta while Firefox clients send Asia/Kolkata
    expect(canonicalTimeZone('Asia/Kolkata')).not.toBeNull()
    expect(canonicalTimeZone('Asia/Calcutta')).not.toBeNull()
    expect(canonicalTimeZone('UTC')).not.toBeNull()
    expect(canonicalTimeZone('EST')).not.toBeNull()
    expect(canonicalTimeZone('Etc/GMT+5')).not.toBeNull()
  })

  it('rejects fixed-offset IDs', () => {
    expect(canonicalTimeZone('+08:00')).toBeNull()
    expect(canonicalTimeZone('-23:59')).toBeNull()
    expect(canonicalTimeZone('+0800')).toBeNull()
  })

  it('rejects empty, non-string, padded and unknown input without throwing', () => {
    expect(canonicalTimeZone('')).toBeNull()
    expect(canonicalTimeZone(' Asia/Manila')).toBeNull()
    expect(canonicalTimeZone('Mars/Base')).toBeNull()
    expect(canonicalTimeZone(undefined)).toBeNull()
    expect(canonicalTimeZone(null)).toBeNull()
    expect(canonicalTimeZone(8)).toBeNull()
    expect(canonicalTimeZone({ toString: () => 'Asia/Manila' })).toBeNull()
  })

  it('never stores anything in the formatter cache', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    const tz = 'America/St_Johns' // not used by any other test, so it is cold here
    canonicalTimeZone(tz)
    zonedParts(Date.UTC(2026, 5, 1), tz)
    expect(spy).toHaveBeenCalledTimes(2)
  })
})

describe('formatter cache', () => {
  it('builds one formatter per zone, however many calls are made', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    const tz = 'Pacific/Chatham' // not used by any other test, so it is cold here
    zonedParts(Date.UTC(2026, 5, 1), tz)
    localToUtc('2026-06-01', '08:00', tz)
    localToUtc('2026-09-27', '02:45', tz) // spring-forward gap, takes the slow path
    zonedParts(Date.UTC(2026, 5, 2), tz)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('shares one formatter between letter-case variants of a zone', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    const instant = Date.UTC(2026, 5, 1, 12, 0)
    // Pacific/Marquesas is not used by any other test, so it is cold here
    const parts = zonedParts(instant, 'Pacific/Marquesas')
    expect(zonedParts(instant, 'pacific/marquesas')).toEqual(parts)
    expect(zonedParts(instant, 'PACIFIC/MARQUESAS')).toEqual(parts)
    expect(localToUtc('2026-06-01', '08:00', 'pacific/MARQUESAS')).toBe(
      localToUtc('2026-06-01', '08:00', 'Pacific/Marquesas'),
    )
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('localToUtc', () => {
  it('converts Manila wall time (UTC+8, no DST)', () => {
    expect(localToUtc('2026-12-05', '08:00', 'Asia/Manila')).toBe(Date.UTC(2026, 11, 5, 0, 0))
  })

  it('moves a time inside a spring-forward gap to the first valid minute', () => {
    // New York 2026-03-08: 02:00-02:59 does not exist
    expect(localToUtc('2026-03-08', '02:30', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 0)) // 03:00 EDT
    expect(localToUtc('2026-03-08', '02:00', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 0))
    expect(localToUtc('2026-03-08', '02:59', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 0))
  })

  it('picks the first occurrence of a repeated fall-back time', () => {
    // New York 2026-11-01: 01:30 happens twice; first is EDT (UTC-4)
    expect(localToUtc('2026-11-01', '01:30', 'America/New_York')).toBe(Date.UTC(2026, 10, 1, 5, 30))
  })

  it('leaves ordinary times on transition days alone', () => {
    expect(localToUtc('2026-03-08', '01:59', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 6, 59)) // EST
    expect(localToUtc('2026-03-08', '03:00', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 0)) // EDT
    expect(localToUtc('2026-11-01', '00:30', 'America/New_York')).toBe(Date.UTC(2026, 10, 1, 4, 30)) // EDT
    expect(localToUtc('2026-11-01', '02:00', 'America/New_York')).toBe(Date.UTC(2026, 10, 1, 7, 0)) // EST
  })

  it('handles transitions east of UTC (Paris)', () => {
    // 2026-03-29: 02:00-02:59 skipped, 03:00 CEST = 01:00Z
    expect(localToUtc('2026-03-29', '02:30', 'Europe/Paris')).toBe(Date.UTC(2026, 2, 29, 1, 0))
    // 2026-10-25: 02:30 happens twice; first is CEST (UTC+2) = 00:30Z
    expect(localToUtc('2026-10-25', '02:30', 'Europe/Paris')).toBe(Date.UTC(2026, 9, 25, 0, 30))
    expect(localToUtc('2026-10-25', '03:00', 'Europe/Paris')).toBe(Date.UTC(2026, 9, 25, 2, 0)) // CET
  })

  it('handles a 30-minute gap (Lord Howe)', () => {
    // 2026-10-04: 02:00 jumps to 02:30 (UTC+10:30 -> UTC+11)
    expect(localToUtc('2026-10-04', '02:15', 'Australia/Lord_Howe')).toBe(Date.UTC(2026, 9, 3, 15, 30))
    expect(localToUtc('2026-10-04', '02:30', 'Australia/Lord_Howe')).toBe(Date.UTC(2026, 9, 3, 15, 30))
  })

  it('handles a gap that starts at midnight (Havana)', () => {
    // 2026-03-08: 00:00 jumps to 01:00 (UTC-5 -> UTC-4)
    expect(localToUtc('2026-03-08', '00:30', 'America/Havana')).toBe(Date.UTC(2026, 2, 8, 5, 0))
  })

  it('handles a gap that swallows a whole day (Apia skipped 2011-12-30)', () => {
    // first valid minute is 2011-12-31 00:00 at UTC+14
    expect(localToUtc('2011-12-30', '12:00', 'Pacific/Apia')).toBe(Date.UTC(2011, 11, 30, 10, 0))
  })

  it('never lands before the requested time on transition days', () => {
    for (const [date, tz] of [
      ['2026-03-08', 'America/New_York'],
      ['2026-11-01', 'America/New_York'],
      ['2026-10-25', 'Europe/Paris'],
    ] as const) {
      for (let minute = 0; minute < 24 * 60; minute += 5) {
        const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
        const parts = zonedParts(localToUtc(date, time, tz), tz)
        // either the time exists and comes back unchanged, or it was in a gap and moved forward
        expect(parts.date).toBe(date)
        expect(parts.time >= time).toBe(true)
      }
    }
  })
})

describe('zonedParts', () => {
  it('reads date, time and weekday in a zone', () => {
    expect(zonedParts(Date.UTC(2026, 11, 4, 16, 30), 'Asia/Manila')).toEqual({
      date: '2026-12-05',
      time: '00:30',
      weekday: 6,
    })
  })

  it('reports local midnight as 00:00, never 24:00', () => {
    expect(zonedParts(Date.UTC(2026, 11, 4, 16, 0), 'Asia/Manila')).toEqual({
      date: '2026-12-05',
      time: '00:00',
      weekday: 6,
    })
  })

  it('numbers Sunday as 0', () => {
    expect(zonedParts(Date.UTC(2026, 11, 6, 12, 0), 'UTC').weekday).toBe(0)
  })

  it('follows DST offsets', () => {
    expect(zonedParts(Date.UTC(2026, 2, 8, 6, 59), 'America/New_York').time).toBe('01:59')
    expect(zonedParts(Date.UTC(2026, 2, 8, 7, 0), 'America/New_York').time).toBe('03:00')
  })
})

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })

  it('handles leap days, zero and long spans', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01')
    expect(addDays('2026-12-05', 0)).toBe('2026-12-05')
    expect(addDays('2026-01-01', 365)).toBe('2027-01-01')
  })

  it('keeps four-digit years below 100 intact', () => {
    expect(addDays('0099-12-31', 1)).toBe('0100-01-01')
  })
})

describe('weekdayOf', () => {
  it('numbers Sunday as 0', () => {
    expect(weekdayOf('2026-12-06')).toBe(0)
    expect(weekdayOf('2026-12-05')).toBe(6)
    expect(weekdayOf('2026-12-07')).toBe(1)
  })
})
