import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { limitedText, Stats } from './stats';
import { Stats as StatsData } from './stats-types';

function fixture(overrides: Partial<StatsData> = {}): StatsData {
  return {
    generatedAt: '2026-10-20T12:00:00Z',
    range: '90d',
    since: '2026-07-22T12:00:00Z',
    behind: {
      containers: [
        {
          name: 'grafana',
          stack: 'monitoring',
          running: '11.6.0',
          latest: '12.2.1',
          class: 'major',
          level: 'breaking',
          releasesBehind: 9,
          behindSince: '2026-07-20T00:00:00Z',
        },
        { name: 'nginx', running: '1.29.0', latest: '1.31.7', class: 'minor', level: 'none', review: 'reviewed', releasesBehind: 0 },
      ],
      applied: {
        total: 14,
        perStack: [{ stack: 'home', count: 8 }, { stack: '', count: 6 }, { stack: '', removed: true, count: 2 }],
        perWeek: [{ week: '2026-10-12', count: 3 }, { week: '2026-10-19', count: 0 }],
      },
      timeToUpdate: {
        count: 6,
        medianMs: 3 * 86_400_000,
        byClass: [
          { kind: 'patch', count: 4, medianMs: 86_400_000 },
          { kind: 'minor', count: 2, medianMs: 9 * 86_400_000 },
          { kind: 'major', count: 0 },
        ],
        byLevel: [
          { kind: 'none', count: 5, medianMs: 2 * 86_400_000 },
          { kind: 'attention', count: 0 },
          { kind: 'breaking', count: 1, medianMs: 18 * 86_400_000 },
        ],
      },
      fromMessage: { count: 0 },
      now: { at: '2026-10-20T12:00:00Z', checked: 8, upToDate: 7, updates: 1, attention: 0, breaking: 1, releasesBehind: 9 },
      tide: [
        { at: '2026-10-19T12:00:00Z', checked: 8, upToDate: 6, updates: 2, attention: 0, breaking: 1, releasesBehind: 14 },
        { at: '2026-10-20T12:00:00Z', checked: 8, upToDate: 7, updates: 1, attention: 0, breaking: 1, releasesBehind: 9 },
      ],
      softwareAge: {
        count: 4,
        medianMs: 400 * 86_400_000,
        oldest: [
          { name: 'mosquitto', running: '2.0.15', released: '2024-10-20T12:00:00Z' },
          { name: 'nginx', running: '1.29.0', released: '2025-10-20T12:00:00Z', latest: true },
        ],
      },
      calendar: [
        { day: '2026-10-18', checked: 0, upToDate: 0 },
        { day: '2026-10-19', checked: 8, upToDate: 6 },
        { day: '2026-10-20', checked: 8, upToDate: 7 },
      ],
    },
    upstream: {
      repos: [
        {
          repo: 'grafana/grafana',
          url: 'https://github.com/grafana/grafana',
          containers: ['grafana'],
          releases: 12,
          breaking: 2,
          attention: 1,
          lastRelease: '2026-10-15T00:00:00Z',
          medianGapDays: 6.5,
        },
      ],
      perMonth: [{ month: '2026-09', releases: 7, breaking: 1, attention: 1 }, { month: '2026-10', releases: 5, breaking: 1, attention: 0 }],
      biggestJumps: [{ name: 'grafana', from: '10.4.0', to: '11.6.0', at: '2026-09-01T00:00:00Z', ms: 1, releases: 24, class: 'major' }],
    },
    health: {
      runs: { total: 60, failed: 2, byTrigger: { startup: 3, schedule: 55, manual: 2 }, medianMs: 4200, slowestMs: 31_000 },
      durations: [
        { at: '2026-10-19T06:00:00Z', ms: 4000, images: 9, failed: false },
        { at: '2026-10-20T06:00:00Z', ms: 5000, images: 9, failed: false },
      ],
      failing: [{ name: 'mosquitto', kind: 'rate-limit', error: 'toomanyrequests', since: '2026-10-20T06:00:00Z' }],
      failuresByKind: [{ kind: 'rate-limit', count: 4 }, { kind: 'other', count: 1 }],
      requests: [{ day: '2026-10-19', registry: 40, github: 12, gitlab: 0, limitedRegistry: 1, limitedNotes: 0 }],
      requestsPer: 'day',
      requestTotals: { registry: 40, github: 12, gitlab: 0, limitedRegistry: 1, limitedNotes: 0 },
      github: { token: false },
    },
    ai: {
      months: [{ month: '2026-10', calls: 3, failed: 0, inputTokens: 12_000, outputTokens: 900 }],
      byModel: [{ provider: 'anthropic', model: 'claude-haiku', calls: 3, failed: 0, inputTokens: 12_000, outputTokens: 900 }],
      calls: 3,
      failed: 0,
      manual: 1,
      auto: 2,
      extended: 0,
      medianMs: 4200,
    },
    lifetime: {
      since: '2026-07-01T00:00:00Z',
      startedAt: '2026-10-20T08:00:00Z',
      containersTracked: 9,
      releasesStored: 410,
      notesWords: 372_000,
      breakingFlagged: 17,
    },
    ...overrides,
  };
}

describe('Stats', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem('tidemark.statsRange');
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
  });

  async function render(stats: StatsData = fixture()) {
    const component = TestBed.createComponent(Stats);
    component.detectChanges();
    http.expectOne('/api/stats?range=90d').flush(stats);
    await component.whenStable();
    component.detectChanges();
    return component;
  }

  it('shows a skeleton first, then the sections', async () => {
    const component = TestBed.createComponent(Stats);
    component.detectChanges();
    const el = component.nativeElement as HTMLElement;
    expect(el.querySelector('tm-stats-skeleton')).not.toBeNull();
    http.expectOne('/api/stats?range=90d').flush(fixture());
    await component.whenStable();
    component.detectChanges();
    expect(el.querySelector('tm-stats-skeleton')).toBeNull();
    for (const id of ['behind', 'upstream', 'health', 'ai', 'lifetime']) {
      expect(el.querySelector(`[data-testid="stats-${id}"]`), id).not.toBeNull();
    }
    // Longest behind: only containers with a known release date (nginx has no notes).
    const behind = el.querySelector('[data-testid="longest-behind"]')!;
    expect([...behind.querySelectorAll('a')].map((a) => a.textContent?.trim())).toEqual(['grafana']);
    expect(behind.textContent).toContain('9 releases');
    expect(el.textContent).toMatch(/Ungrouped\s*6\s*Removed containers\s*2/);
    expect(el.querySelector('[data-testid="repo-flagged"]')?.textContent).toMatch(/2 breaking\s+1 attention/);
    expect(el.querySelector('[data-testid="failing"]')?.textContent).toContain('mosquitto');
    expect(flat(text(el, 'limited')).trim()).toBe('1 rate limited (registry)');
  });

  function withBehind(patch: Partial<StatsData['behind']>): StatsData {
    const base = fixture();
    return { ...base, behind: { ...base.behind, ...patch } };
  }
  const text = (el: Element, id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent ?? '';
  const flat = (t: string) => t.replace(/\s+/g, ' ');

  it('labels checks on an older tag list in failures by reason, with a note', async () => {
    let el = (await render()).nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="stale-tags-note"]')).toBeNull();
    http.verify();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    const base = fixture();
    const data = { ...base, health: { ...base.health, failuresByKind: [{ kind: 'stale-tags', count: 3 }] } };
    el = (await render(data)).nativeElement as HTMLElement;
    expect(el.querySelector('tm-bar-list[label="Failures by reason"]')?.textContent).toContain('Older tag list used');
    expect(el.querySelector('[data-testid="stale-tags-note"]')).not.toBeNull();
  });

  it('takes "Up to date now" from behind.now, not the tide', async () => {
    const component = await render();
    expect(flat(text(component.nativeElement, 'behind-tiles'))).toContain('88%7 of 8 containers');
    const empty = await renderAgain(withBehind({ now: undefined }));
    expect(flat(text(empty, 'behind-tiles'))).toContain('No check yet');
  });

  async function renderAgain(stats: StatsData): Promise<HTMLElement> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    return (await render(stats)).nativeElement as HTMLElement;
  }

  it('draws the retry wait under the check duration, and notes retried tag lists', async () => {
    const base = fixture();
    const durations = [
      base.health.durations[0],
      { at: '2026-10-20T06:00:00Z', ms: 42_000, images: 9, failed: false, retryWaitMs: 26_000, retried: 3, retriedFresh: 2 },
    ];
    const el = await renderAgain({ ...base, health: { ...base.health, durations } });
    const chart = el.querySelector('tm-time-chart[label="Check duration"]')!;
    expect(chart.querySelector('.tm-chart-part')).not.toBeNull();
    expect(chart.querySelector('ul')?.textContent).toMatch(/Duration\s*Retry wait/);
    const rows = [...chart.querySelectorAll('.sr-only tbody tr')].map((r) => flat(r.textContent!));
    expect(rows[0]).not.toContain('retried');
    expect(rows[1]).toContain('42 s');
    expect(rows[1]).toContain('26 s');
    expect(rows[1]).toContain('9 images · 3 tag lists retried, 2 fresh');
  });

  it('marks lower bounds with a plus', async () => {
    const base = fixture();
    const stats = withBehind({ containers: base.behind.containers.map((c) => ({ ...c, releasesPartial: c.name === 'grafana' })) });
    stats.upstream.biggestJumps[0].partial = true;
    const el = await renderAgain(stats);
    expect(flat(text(el, 'behind-tiles'))).toContain('9+');
    expect(text(el, 'longest-behind')).toContain('9+ releases');
    expect(el.textContent).toContain('24+ releases');
  });

  it('shows time to update by kind on one scale, and an empty text without data', async () => {
    const el = await renderAgain(fixture());
    const card = flat(text(el, 'time-by-kind'));
    expect(card).toContain('By class');
    expect(card).toContain('Patch4 updates1 day');
    expect(card).toContain('Calm5 updates2 days');
    expect(card).toContain('Breaking1 update2 weeks');
    const widths = [...el.querySelectorAll<HTMLElement>('[data-testid="time-by-kind"] [aria-hidden="true"] > div')].map((b) => b.style.width);
    // One scale for both groups: the 18 day breaking median is the full bar; empty rows draw none.
    expect(widths.map((w) => Math.round(parseFloat(w)))).toEqual([6, 50, 11, 100]);

    const none = (kinds: string[]) => kinds.map((kind) => ({ kind, count: 0 }));
    const emptyEl = await renderAgain(
      withBehind({ timeToUpdate: { count: 0, byClass: none(['patch', 'minor', 'major']), byLevel: none(['none', 'attention', 'breaking']) } }),
    );
    expect(text(emptyEl, 'time-by-kind-empty')).toContain('Needs release dates');
    expect(emptyEl.querySelector('[data-testid="time-by-kind"]')).toBeNull();
  });

  it('shows "From message to update" only with matches', async () => {
    expect(text(await renderAgain(fixture()), 'behind-tiles')).not.toContain('From message');
    const el = await renderAgain(withBehind({ fromMessage: { count: 5, medianMs: 3 * 3_600_000 } }));
    const tiles = flat(text(el, 'behind-tiles'));
    expect(tiles).toContain('From message to update');
    expect(tiles).toContain('3 h');
    expect(tiles).toContain('after the last message, 5 updates');
  });

  it('flags quiet upstreams in the table and above it', async () => {
    const stats = fixture();
    stats.upstream.repos.push({ ...stats.upstream.repos[0], repo: 'old/thing', url: 'https://github.com/old/thing', lastRelease: '2025-08-01T00:00:00Z', quiet: true });
    const el = await renderAgain(stats);
    expect(text(el, 'quiet-repos')).toContain('1 repo quiet for 9+ months');
    const rows = el.querySelectorAll('[data-testid="repos-table"] tbody tr');
    expect(rows[0].textContent).not.toContain('Quiet');
    expect(rows[1].textContent).toContain('Quiet');
    expect(el.querySelector('[data-testid="quiet-repos"]')).not.toBeNull();
    expect(text(await renderAgain(fixture()), 'quiet-repos')).toBe('');
  });

  it('shows the median software age and the oldest software running', async () => {
    const el = await renderAgain(fixture());
    expect(flat(text(el, 'software-age'))).toContain("Median software age13 monthsof 4 containers' releases");
    const card = el.querySelector('[data-testid="oldest-software"]')!;
    expect([...card.querySelectorAll('a')].map((a) => a.textContent?.trim())).toEqual(['mosquitto', 'nginx']);
    expect(flat(card.textContent ?? '')).toContain('mosquitto2.0.152 years');
    expect(flat(card.textContent ?? '')).toContain('nginx1.29.0 · latest12 months');

    const none = await renderAgain(withBehind({ softwareAge: { count: 0, oldest: [] } }));
    expect(flat(text(none, 'software-age'))).toContain('—needs release notes');
    expect(text(none, 'oldest-software')).toContain('Needs release notes');
    const docker = await renderAgain({ ...withBehind({ softwareAge: { count: 0, oldest: [] } }), partial: true });
    expect(text(docker, 'oldest-software')).toContain('Not available without Docker');
  });

  it('draws the tide calendar with a note per counted day, and says when there are no checks', async () => {
    const el = await renderAgain(fixture());
    const cal = el.querySelector('[data-testid="tide-calendar"]')!;
    expect(cal.textContent).toContain('7 of 8 up to date');
    expect(cal.textContent).toContain('6 of 8 up to date');
    const empty = await renderAgain(withBehind({ calendar: [] }));
    expect(text(empty, 'tide-calendar')).toContain('No checks in this range');
  });

  describe('most breaking upstream', () => {
    const repo = (name: string, breaking: number, attention: number) => ({
      repo: name,
      url: `https://github.com/${name}`,
      containers: [],
      releases: 10,
      breaking,
      attention,
    });
    function withRepos(repos: StatsData['upstream']['repos'], range: StatsData['range'] = '90d'): StatsData {
      const base = fixture();
      return { ...base, range, upstream: { ...base.upstream, repos } };
    }

    it('names the repo with most breaking flags, linked, with the range', async () => {
      const el = await renderAgain(withRepos([repo('a/small', 1, 5), repo('grafana/grafana', 6, 0)]));
      expect(flat(text(el, 'most-breaking')).trim()).toBe('grafana/grafanaflagged breaking 6 times in 90 days');
      expect(el.querySelector('[data-testid="most-breaking"] a')?.getAttribute('href')).toBe('https://github.com/grafana/grafana');
      expect(flat(text(await renderAgain(withRepos([repo('a/b', 1, 0)], 'all')), 'most-breaking'))).toContain('1 time in all stored releases');
    });

    it('breaks ties by attention, then name', async () => {
      const byAttention = await renderAgain(withRepos([repo('a/first', 2, 0), repo('b/second', 2, 3)]));
      expect(text(byAttention, 'most-breaking')).toContain('b/second');
      const byName = await renderAgain(withRepos([repo('b/second', 2, 1), repo('a/first', 2, 1)]));
      expect(text(byName, 'most-breaking')).toContain('a/first');
    });

    it('is hidden when no repo has a breaking release', async () => {
      const el = await renderAgain(withRepos([repo('a/b', 0, 4)]));
      expect(el.querySelector('[data-testid="most-breaking"]')).toBeNull();
    });
  });

  it('adds a pages hint to "Release notes read", and leaves it out at zero words', async () => {
    const el = await renderAgain(fixture());
    expect(flat(text(el, 'stats-lifetime'))).toContain('Release notes read410about 1,240 pages');
    const base = fixture();
    const zero = await renderAgain({ ...base, lifetime: { ...base.lifetime, notesWords: 0 } });
    expect(flat(text(zero, 'stats-lifetime'))).not.toContain('about');
  });

  it('hides the AI section without ai stats', async () => {
    const component = await render(fixture({ ai: undefined }));
    expect((component.nativeElement as HTMLElement).querySelector('[data-testid="stats-ai"]')).toBeNull();
  });

  it('refetches with the new range when it changes', async () => {
    const component = await render();
    const el = component.nativeElement as HTMLElement;
    const button = [...el.querySelectorAll<HTMLButtonElement>('[data-testid="range"] button')].find((b) => b.textContent?.includes('1 year'))!;
    button.click();
    component.detectChanges();
    TestBed.tick();
    http.expectOne('/api/stats?range=1y').flush(fixture({ range: '1y' }));
    await component.whenStable();
    component.detectChanges();
    expect(localStorage.getItem('tidemark.statsRange')).toBe('1y');
    // The previous data stays while loading and the page keeps its sections.
    expect(el.querySelector('[data-testid="stats-behind"]')).not.toBeNull();
  });

  it('says when Docker could not be reached', async () => {
    const component = await render(fixture({ partial: true, behind: { ...fixture().behind, containers: [] } }));
    const el = component.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="stats-partial"]')?.textContent).toContain("Docker couldn't be reached");
    expect(el.querySelector('[data-testid="longest-behind"]')?.textContent).toContain('Not available without Docker');
  });

  it('shows an error callout when the first load fails', async () => {
    const component = TestBed.createComponent(Stats);
    component.detectChanges();
    http.expectOne('/api/stats?range=90d').flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });
    await component.whenStable();
    component.detectChanges();
    const callout = (component.nativeElement as HTMLElement).querySelector('[data-testid="stats-error"]');
    expect(callout?.textContent).toContain("Couldn't load stats.");
    expect(callout?.textContent).toContain('boom');
  });

  it('splits rate-limited requests by source', () => {
    const counts = { registry: 300, github: 20, gitlab: 2, limitedRegistry: 0, limitedNotes: 0 };
    expect(limitedText(counts)).toBeUndefined();
    expect(limitedText({ ...counts, limitedRegistry: 16, limitedNotes: 2 })).toBe('18 rate limited (16 registry, 2 release notes)');
    expect(limitedText({ ...counts, limitedNotes: 3 })).toBe('3 rate limited (release notes)');
  });
});
