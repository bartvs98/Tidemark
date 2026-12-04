import { Component, computed, effect, inject, linkedSignal, LOCALE_ID, signal } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import {
  SegmentOption,
  TmBadge,
  TmButton,
  TmCallout,
  TmCard,
  TmIcon,
  TmSection,
  TmSegmented,
  TmTooltip,
} from '../ui';
import { BarListItem, CalendarDay, ChartTone, TmBarChart, TmBarList, TmCalendarChart, TmStat, TmTimeChart } from '../ui/charts';
import { ErrorKind } from '../dashboard/containers';
import { errorKindLabel } from '../dashboard/format';
import { formatDuration, formatTokens } from '../detail/ai-format';
import { shortDate, timeAgo } from '../detail/dates';
import { behindFor, capitalize, count, dayLabel, longDuration, monthLabel, percent } from './stats-format';
import { StatsSkeleton } from './stats-skeleton/stats-skeleton';
import { AppliedUpdate, KindMedian, RequestCounts, Stats as StatsData, StatsRange } from './stats-types';

const RANGE_KEY = 'tidemark.statsRange';
const RANGES: SegmentOption<StatsRange>[] = [
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: '1y', label: '1 year' },
  { value: 'all', label: 'All' },
];
/** Rows of the "Behind" table shown before "Show all". */
const TOP_BEHIND = 5;

/** The stats page: what Tidemark has seen over time (GET /api/stats). */
@Component({
  selector: 'tm-stats',
  imports: [
    RouterLink,
    StatsSkeleton,
    TmBadge,
    TmBarChart,
    TmBarList,
    TmButton,
    TmCalendarChart,
    TmCallout,
    TmCard,
    TmIcon,
    TmSection,
    TmSegmented,
    TmStat,
    TmTimeChart,
    TmTooltip,
  ],
  templateUrl: './stats.html',
  host: { class: 'block' },
})
export class Stats {
  private readonly locale = inject(LOCALE_ID);

  protected readonly ranges = RANGES;
  protected readonly range = signal<StatsRange>(readRange());
  protected readonly resource = httpResource<StatsData>(() => `/api/stats?range=${this.range()}`);

  // value() throws in the error state, so go through hasValue(). The last good response stays
  // while a new range loads or a refresh fails.
  protected readonly data = linkedSignal<StatsData | undefined, StatsData | undefined>({
    source: () => (this.resource.hasValue() ? this.resource.value() : undefined),
    computation: (stats, previous) => stats ?? previous?.value,
  });
  /** The range the shown data belongs to; the control moves first, so a spinner-free fade tells it's loading. */
  protected readonly loading = computed(() => this.resource.isLoading());

  protected readonly errorMessage = computed(() => {
    const err = this.resource.error();
    if (err instanceof HttpErrorResponse) {
      return (err.error as { error?: string } | null)?.error ?? `The API answered ${err.status} ${err.statusText}.`;
    }
    return err ? String(err) : '';
  });

  private readonly now = computed(() => {
    const generated = this.data()?.generatedAt;
    return generated ? new Date(generated).getTime() : Date.now();
  });


  // ── Behind & updates ──
  protected readonly behindStats = computed(() => {
    const d = this.data();
    if (!d) return undefined;
    const last = d.behind.now;
    const behindTotal = d.behind.containers.reduce((sum, c) => sum + c.releasesBehind, 0);
    const partial = d.behind.containers.some((c) => c.releasesPartial);
    const median = d.behind.timeToUpdate.medianMs;
    const fromMessage = d.behind.fromMessage;
    const age = d.behind.softwareAge;
    return {
      upToDate: last && last.checked ? percent(last.upToDate / last.checked) : '—',
      upToDateHint: last && last.checked ? `${last.upToDate} of ${count(last.checked, 'container')}` : 'No check yet',
      applied: d.behind.applied.total,
      median: median === undefined ? '—' : longDuration(median),
      medianHint:
        d.behind.timeToUpdate.count > 0
          ? `from release to update, ${count(d.behind.timeToUpdate.count, 'update')}`
          : 'Needs release dates',
      releasesBehind: partial ? `${behindTotal}+` : behindTotal,
      releasesHint: `across ${count(d.behind.containers.length, 'container')}`,
      fromMessage:
        fromMessage.count > 0 && fromMessage.medianMs !== undefined ? longDuration(fromMessage.medianMs) : undefined,
      fromMessageHint: `after the last message, ${count(fromMessage.count, 'update')}`,
      softwareAge: age.medianMs === undefined ? '—' : longDuration(age.medianMs),
      softwareAgeHint:
        age.count > 0 && age.medianMs !== undefined ? `of ${count(age.count, 'container')}${age.count === 1 ? "'s" : "'"} releases` : 'needs release notes',
    };
  });
  protected readonly tidePoints = computed(
    () =>
      // A run that checked nothing (every check failed) has no ratio to plot.
      this.data()?.behind.tide.filter((p) => p.checked > 0).map((p) => ({
        at: p.at,
        value: p.upToDate / p.checked,
        note: `${p.upToDate} of ${p.checked} up to date`,
      })) ?? [],
  );
  /** Update debt per run: releases between running and latest over all updates (stored notes). */
  protected readonly debtPoints = computed(
    () =>
      this.data()?.behind.tide.filter((p) => p.checked > 0).map((p) => ({
        at: p.at,
        value: p.releasesBehind,
        note: `${count(p.updates, 'open update')}`,
      })) ?? [],
  );
  protected readonly weekBars = computed(
    () =>
      this.data()?.behind.applied.perWeek.map((w) => ({
        label: dayLabel(w.week, this.locale),
        segments: [{ value: w.count, name: 'Updates' }],
      })) ?? [],
  );
  protected readonly stackItems = computed(
    () =>
      this.data()?.behind.applied.perStack.map((s) => ({
        label: s.removed ? 'Removed containers' : s.stack || 'Ungrouped',
        value: s.count,
      })) ?? [],
  );
  /** Current updates by how long ago the first newer release came out (needs release notes); top 5. */
  protected readonly behindItems = computed(() =>
    (this.data()?.behind.containers ?? [])
      .filter((c) => c.behindSince)
      .slice(0, TOP_BEHIND)
      .map((c) => ({
        label: c.name,
        value: this.now() - new Date(c.behindSince!).getTime(),
        display: behindFor(c.behindSince, this.now()),
        hint: releasesText(c.releasesBehind, c.releasesPartial),
        href: `/containers/${encodeURIComponent(c.name)}`,
      })),
  );
  /** One square per UTC day; a day without a counted run has no value. */
  protected readonly calendarDays = computed<CalendarDay[]>(
    () =>
      this.data()?.behind.calendar.map((c) => ({
        day: c.day,
        value: c.checked > 0 ? c.upToDate / c.checked : undefined,
        note: c.checked > 0 ? `${c.upToDate} of ${c.checked} up to date` : undefined,
      })) ?? [],
  );
  /** The five oldest releases still running (needs release notes), oldest first. */
  protected readonly ageItems = computed(() =>
    (this.data()?.behind.softwareAge.oldest ?? []).map((r) => ({
      label: r.name,
      value: this.now() - new Date(r.released).getTime(),
      display: longDuration(Math.max(0, this.now() - new Date(r.released).getTime())),
      hint: r.running,
      hintMono: true,
      hintNote: r.latest ? 'latest' : undefined,
      href: `/containers/${encodeURIComponent(r.name)}`,
    })),
  );
  /** Median time to update by class and by level, on one scale so the bars compare across both groups. */
  protected readonly kindGroups = computed(() => {
    const t = this.data()?.behind.timeToUpdate;
    if (!t) return undefined;
    const row = (k: KindMedian, label: string, tone: ChartTone = 'accent'): BarListItem => ({
      label,
      value: k.medianMs ?? 0,
      display: k.medianMs === undefined ? '—' : longDuration(k.medianMs),
      hint: count(k.count, 'update'),
      tone,
    });
    const byClass = t.byClass.map((k) => row(k, capitalize(k.kind)));
    const byLevel = t.byLevel.map((k) =>
      row(k, k.kind === 'none' ? 'Calm' : capitalize(k.kind), k.kind === 'none' ? 'accent' : (k.kind as ChartTone)),
    );
    const hasData = [...t.byClass, ...t.byLevel].some((k) => k.count > 0);
    return { byClass, byLevel, hasData, max: Math.max(0, ...byClass.map((i) => i.value), ...byLevel.map((i) => i.value)) };
  });

  // ── Upstream ──
  protected readonly jumpItems = computed(
    () =>
      this.data()?.upstream.biggestJumps.map((j) => ({
        label: `${j.from} → ${j.to}`,
        mono: true,
        value: j.releases,
        display: releasesText(j.releases, j.partial),
        hint: j.name,
        href: `/containers/${encodeURIComponent(j.name)}`,
      })) ?? [],
  );
  protected readonly monthBars = computed(() => {
    const months = this.data()?.upstream.perMonth ?? [];
    const withYear = months.length > 12;
    return months.map((m) => ({
      label: monthLabel(m.month, this.locale, withYear),
      segments: [
        { value: Math.max(0, m.releases - m.breaking - m.attention), tone: 'accent' as const, name: 'Calm' },
        { value: m.attention, tone: 'attention' as const, name: 'Attention' },
        { value: m.breaking, tone: 'breaking' as const, name: 'Breaking' },
      ],
      faded: m.partial,
      note: m.partial ? 'Leaves out repos whose notes start later' : undefined,
    }));
  });
  protected readonly quietRepos = computed(() => this.data()?.upstream.repos.filter((r) => r.quiet).length ?? 0);
  /** The repo flagged breaking most often in range (ties: more attention, then name); none when no repo has any. */
  protected readonly mostBreaking = computed(() => {
    const repos = (this.data()?.upstream.repos ?? []).filter((r) => r.breaking > 0);
    if (!repos.length) return undefined;
    const top = [...repos].sort((a, b) => b.breaking - a.breaking || b.attention - a.attention || a.repo.localeCompare(b.repo))[0];
    const span = { '30d': 'in 30 days', '90d': 'in 90 days', '1y': 'in the last year', all: 'in all stored releases' }[
      this.data()!.range
    ];
    return { repo: top.repo, url: top.url, times: count(top.breaking, 'time'), span };
  });
  protected readonly partialMonths = computed(() => this.data()?.upstream.perMonth.some((m) => m.partial) ?? false);

  // ── Check health ──
  protected readonly healthStats = computed(() => {
    const h = this.data()?.health;
    if (!h) return undefined;
    const { runs, github, requestTotals } = h;
    let quota: string;
    let quotaHint: string;
    if (github.remaining !== undefined && github.limit !== undefined) {
      quota = `${github.remaining.toLocaleString('en-US')} of ${github.limit.toLocaleString('en-US')}`;
      quotaHint = github.resetAt ? `resets ${timeAgoOrIn(github.resetAt, this.now())}` : github.token ? 'with a token' : 'without a token';
    } else if (github.token) {
      quota = 'With a token';
      quotaHint = '5,000 requests an hour';
    } else {
      quota = '60/h';
      quotaHint = 'per IP, without a token';
    }
    return {
      runs: runs.total,
      runsHint: `${runs.byTrigger.schedule} scheduled · ${runs.byTrigger.manual} manual · ${runs.byTrigger.startup} at startup`,
      failed: runs.failed,
      median: runs.medianMs === undefined ? '—' : formatDuration(runs.medianMs),
      slowest: runs.slowestMs === undefined ? undefined : `slowest ${formatDuration(runs.slowestMs)}`,
      quota,
      quotaHint,
      limited: limitedText(requestTotals),
      requests: requestTotals.registry + requestTotals.github + requestTotals.gitlab,
    };
  });
  protected readonly durationPoints = computed(
    () =>
      this.data()?.health.durations.map((p) => ({
        at: p.at,
        value: p.ms,
        part: p.retryWaitMs,
        note:
          `${count(p.images, 'image')}${p.failed ? ' · failed' : ''}` +
          (p.retried ? ` · ${count(p.retried, 'tag list')} retried, ${p.retriedFresh ?? 0} fresh` : ''),
      })) ?? [],
  );
  protected readonly requestBars = computed(() => {
    const h = this.data()?.health;
    if (!h) return [];
    return h.requests.map((r) => ({
      label: dayLabel(r.day, this.locale),
      segments: [
        { value: r.registry, tone: 'accent' as const, name: 'Registry' },
        // One segment for both forges: two greys couldn't be told apart.
        { value: r.github + r.gitlab, tone: 'muted' as const, name: 'Release notes' },
      ],
      note: limitedText(r),
    }));
  });
  protected readonly requestsTitle = computed(() =>
    this.data()?.health.requestsPer === 'week' ? 'Requests per week' : 'Requests per day',
  );
  protected readonly failureLabel = failureLabel;
  protected readonly staleTagsCounted = computed(() => !!this.data()?.health.failuresByKind.some((f) => f.kind === 'stale-tags'));
  protected readonly failureItems = computed(
    () =>
      this.data()?.health.failuresByKind.map((f) => ({
        label: failureLabel(f.kind),
        value: f.count,
      })) ?? [],
  );

  // ── AI usage ──
  protected readonly aiStats = computed(() => {
    const ai = this.data()?.ai;
    if (!ai) return undefined;
    const inTokens = ai.byModel.reduce((sum, m) => sum + m.inputTokens, 0);
    const outTokens = ai.byModel.reduce((sum, m) => sum + m.outputTokens, 0);
    return {
      calls: ai.calls,
      callsHint: `${ai.auto} automatic · ${ai.manual} manual${ai.extended ? ` · ${ai.extended} extended` : ''}`,
      tokensIn: formatTokens(inTokens),
      tokensOut: formatTokens(outTokens),
      failed: ai.failed,
      median: ai.medianMs === undefined ? '—' : formatDuration(ai.medianMs),
    };
  });
  protected readonly tokenBars = computed(() => {
    const months = this.data()?.ai?.months ?? [];
    const withYear = months.length > 12;
    return months.map((m) => ({
      label: monthLabel(m.month, this.locale, withYear),
      segments: [
        { value: m.inputTokens, tone: 'accent' as const, name: 'In' },
        { value: m.outputTokens, tone: 'muted' as const, name: 'Out' },
      ],
    }));
  });

  // ── Lifetime ──
  protected readonly lifetime = computed(() => {
    const d = this.data();
    if (!d) return undefined;
    const l = d.lifetime;
    return {
      since: l.since ? shortDate(l.since, this.locale) : '—',
      sinceHint: l.since ? `${longDuration(Math.max(0, this.now() - new Date(l.since).getTime()))} ago` : undefined,
      fastest: l.fastestUpdate,
      longestBehind: l.longestBehind,
      streak: l.longestStreak,
      streakHint: l.longestStreak
        ? `${shortDate(l.longestStreak.from, this.locale)} to ${shortDate(l.longestStreak.to, this.locale)}`
        : undefined,
      notesHint: pagesHint(l.notesWords),
      uptime: longDuration(Math.max(0, this.now() - new Date(l.startedAt).getTime())),
    };
  });

  constructor() {
    effect(() => storeRange(this.range()));
  }

  protected readonly count = count;
  protected readonly formatDuration = formatDuration;
  protected readonly formatTokens = formatTokens;
  protected readonly longDuration = longDuration;
  protected readonly percentFormat = (v: number): string => percent(v);

  protected date(iso: string): string {
    return shortDate(iso, this.locale);
  }
  protected ago(iso: string): string {
    return timeAgo(iso, this.locale, this.now());
  }
  /** "No release in 11 months", for a quiet repo. */
  protected quietFor(lastRelease: string): string {
    const days = (this.now() - new Date(lastRelease).getTime()) / 86_400_000;
    return `No release in ${count(Math.floor(days / 30.44), 'month')}`;
  }
  protected span(u: AppliedUpdate): string {
    return longDuration(u.ms);
  }
  protected gapText(days: number | undefined): string {
    if (days === undefined) return '—';
    if (days < 1) return 'more than daily';
    return days === 1 ? 'daily' : `every ${days} days`;
  }
}

/** "about 1,240 pages" for a word count at 300 words a page; undefined at 0. */
function pagesHint(words: number | undefined): string | undefined {
  return words ? `about ${count(Math.max(1, Math.round(words / 300)), 'page')}` : undefined;
}

/** "12 releases", or "100+ releases" when the stored notes only give a lower bound. */
function releasesText(n: number, partial: boolean | undefined): string {
  return partial ? `${n.toLocaleString('en-US')}+ releases` : count(n, 'release');
}

/** "18 rate limited (16 registry, 2 release notes)", "3 rate limited (registry)"; undefined when none were. */
export function limitedText({ limitedRegistry: registry, limitedNotes: notes }: RequestCounts): string | undefined {
  if (!registry && !notes) return undefined;
  const split = registry && notes ? `${registry} registry, ${notes} release notes` : registry ? 'registry' : 'release notes';
  return `${registry + notes} rate limited (${split})`;
}

/**
 * A failure kind as a label: "Rate limited", "Not found"; unknown kinds ("other") capitalised as they are.
 * `stale-tags` isn't a failed check but a failed refresh: the result came from an older tag list.
 */
function failureLabel(kind: string): string {
  if (kind === 'stale-tags') return 'Older tag list used';
  return capitalize(errorKindLabel(kind as ErrorKind) || kind.replace('-', ' '));
}

/** "in 12 min", "in 3 h" for a time ahead of `now`; "now" once it has passed. */
function timeAgoOrIn(iso: string, now: number): string {
  const ms = new Date(iso).getTime() - now;
  return ms <= 0 ? 'now' : `in ${longDuration(ms)}`;
}

function readRange(): StatsRange {
  try {
    const stored = localStorage.getItem(RANGE_KEY);
    if (stored && RANGES.some((r) => r.value === stored)) return stored as StatsRange;
  } catch {
    // storage blocked: fall back to the default
  }
  return '90d';
}

function storeRange(range: StatsRange): void {
  try {
    localStorage.setItem(RANGE_KEY, range);
  } catch {
    // storage blocked: the choice just won't persist
  }
}
