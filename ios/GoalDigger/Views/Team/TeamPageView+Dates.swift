import SwiftUI

/// Date parsing and cached formatters shared by the Info, Calendar and Table tabs.

extension TeamPageView {
    // MARK: - Date helpers

    /// Template, not a hard format: a device on a 24-hour clock shows "21:00"
    /// instead of an out-of-place "9:00pm".
    static let kickoffLineFmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = copyLocale
        f.setLocalizedDateFormatFromTemplate("EEE d MMM jm")
        f.amSymbol = "am"; f.pmSymbol = "pm"
        return f
    }()

    // Cached formatters — DateFormatter() init is expensive (locale/calendar
    // setup) and each calendar row needs all three. Allocating fresh per
    // call would be ~24 inits per render with 8 fixtures.
    /// English weekday and month names whatever the phone's language (the copy
    /// around them is English, "lör 10 okt" was the Swedish result), with the
    /// phone's own 12/24-hour choice. Same as ContentDetailView (QA NEW-18).
    static let copyLocale: Locale = {
        var c = Locale.Components(locale: Locale(identifier: "en_GB"))
        c.hourCycle = Locale.current.hourCycle
        return Locale(components: c)
    }()
    private static let dayOfWeekFmt: DateFormatter = {
        let f = DateFormatter(); f.locale = copyLocale; f.dateFormat = "EEE"; return f
    }()
    private static let dayMonthFmt: DateFormatter = {
        let f = DateFormatter(); f.locale = copyLocale; f.dateFormat = "d MMM"; return f
    }()
    private static let kickoffTimeFmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = copyLocale
        f.setLocalizedDateFormatFromTemplate("jm")
        f.amSymbol = "am"; f.pmSymbol = "pm"
        return f
    }()

    static func dayOfWeek(_ d: Date) -> String { dayOfWeekFmt.string(from: d).uppercased() }

    /// "16 Sep", and "16 Sep 2027" once the fixture belongs to another calendar
    /// year — a January game in a list read in December otherwise looked like
    /// it was three weeks ago.
    static func dayMonth(_ d: Date) -> String {
        let cal = Calendar.current
        let year = cal.component(.year, from: d)
        let text = dayMonthFmt.string(from: d)
        return year == cal.component(.year, from: Date()) ? text : "\(text) \(year)"
    }
    static func kickoffTime(_ d: Date) -> String { kickoffTimeFmt.string(from: d) }

    /// The routine writes ISO 8601 with or without fractional seconds. A
    /// `.withInternetDateTime`-only parser printed the raw string back at her —
    /// a calendar row reading "2026-09-20T15:00:00.000Z" where a date belongs.
    static func parseISO(_ raw: String) -> Date? {
        isoFormatter.date(from: raw) ?? isoFractionalFormatter.date(from: raw)
    }

    private static let isoFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static let isoFractionalFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
}
