import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChartTone } from '../chart-tip/chart';
import { TimePoint, TmTimeChart } from './time-chart';

describe('TmTimeChart', () => {
  const percent = (v: number) => `${Math.round(v * 100)}%`;

  @Component({
    imports: [TmTimeChart],
    template: `<tm-time-chart label="Up to date" [points]="points()" [max]="1" [format]="percent" [tone]="tone()" [fill]="fill()" />`,
  })
  class Host {
    points = signal<TimePoint[]>([
      { at: '2026-10-01T06:00:00Z', value: 0.5 },
      { at: '2026-10-08T06:00:00Z', value: 0.75, note: '3 updates' },
      { at: '2026-10-15T06:00:00Z', value: 1 },
    ]);
    tone = signal<ChartTone>('accent');
    fill = signal(false);
    percent = percent;
  }

  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, host: fixture.componentInstance, el, svg: () => el.querySelector('svg')! };
  }
  const tip = () => document.body.querySelector<HTMLElement>('tm-chart-tip');

  it('fills its parent with fill, keeping height as the minimum', async () => {
    const { fixture, host, el, svg } = await render();
    const chart = el.querySelector<HTMLElement>('tm-time-chart')!;
    expect(chart.classList.contains('h-full')).toBe(false);
    expect(chart.style.minHeight).toBe('');
    expect(svg().getAttribute('height')).toBe('160');
    host.fill.set(true);
    await fixture.whenStable();
    expect(chart.classList.contains('h-full')).toBe(true);
    expect(chart.style.minHeight).toBe('160px');
    // No layout in the test DOM: until the plot area is measured it draws at height.
    expect(svg().getAttribute('height')).toBe('160');
    expect(svg().closest('.absolute.inset-0')).not.toBeNull();
  });

  it('is a named, focusable image with a data table', async () => {
    const { svg, el } = await render();
    expect(svg().getAttribute('role')).toBe('img');
    expect(svg().getAttribute('aria-label')).toBe('Up to date');
    expect(svg().getAttribute('tabindex')).toBe('0');
    const table = el.querySelector('.sr-only > table')!;
    expect(table.querySelector('caption')!.textContent).toBe('Up to date');
    const rows = [...table.querySelectorAll('tbody tr')].map((r) => r.textContent);
    expect(rows).toEqual(['1 Oct50%', '8 Oct75%3 updates', '15 Oct100%']);
  });

  it('draws one 2px line and an area, gridlines from the y domain', async () => {
    const { el } = await render();
    expect(el.querySelectorAll('.tm-chart-line').length).toBe(1);
    expect(el.querySelectorAll('.tm-chart-area').length).toBe(1);
    const yLabels = [...el.querySelectorAll('text[data-axis="y"]')].map((t) => t.textContent);
    expect(yLabels).toEqual(['0%', '50%', '100%']);
  });

  it('colours the marks by tone', async () => {
    const { fixture, host, el } = await render();
    expect((el.querySelector('.tm-chart-line') as SVGElement).style.stroke).toBe('var(--color-accent)');
    host.tone.set('breaking');
    await fixture.whenStable();
    expect((el.querySelector('.tm-chart-line') as SVGElement).style.stroke).toBe('var(--color-breaking)');
  });

  it('moves a crosshair and tooltip with the arrow keys', async () => {
    const { fixture, svg, el } = await render();
    const key = (k: string) => svg().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    key('ArrowLeft'); // starts at the latest point
    await fixture.whenStable();
    expect(el.querySelector('.tm-chart-crosshair')).not.toBeNull();
    expect(tip()!.textContent).toContain('15 Oct');
    expect(tip()!.textContent).toContain('100%');
    expect(svg().getAttribute('aria-describedby')).toBe(tip()!.id);

    key('ArrowLeft');
    await fixture.whenStable();
    expect(tip()!.textContent).toContain('75%');
    expect(tip()!.textContent).toContain('3 updates');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();
    expect(tip()).toBeNull();
    expect(el.querySelector('.tm-chart-crosshair')).toBeNull();
  });

  it('shows times when points are less than 2 days apart', async () => {
    const { fixture, host, el } = await render();
    host.points.set([
      { at: '2026-10-01T06:00:00Z', value: 0.5 },
      { at: '2026-10-01T12:00:00Z', value: 0.6 },
    ]);
    await fixture.whenStable();
    const first = el.querySelector('tbody tr td')!.textContent!;
    expect(first).toMatch(/^1 Oct, \d\d:\d\d$/);
  });

  it('shows the empty text below 2 points', async () => {
    const { fixture, host, el } = await render();
    host.points.set([{ at: '2026-10-01T06:00:00Z', value: 1 }]);
    await fixture.whenStable();
    expect(el.querySelector('svg')).toBeNull();
    expect(el.textContent).toContain('Fills in after a few check runs');
  });

  describe('with a part series', () => {
    const secs = (v: number) => `${v / 1000} s`;

    @Component({
      imports: [TmTimeChart],
      template: `<tm-time-chart label="Check duration" [points]="points()" [format]="secs" valueLabel="Duration" [partLabel]="partLabel()" />`,
    })
    class PartHost {
      points = signal<TimePoint[]>([
        { at: '2026-10-01T06:00:00Z', value: 4000 },
        { at: '2026-10-08T06:00:00Z', value: 30_000, part: 26_000 },
        { at: '2026-10-15T06:00:00Z', value: 5000 },
      ]);
      partLabel = signal<string | undefined>('Retry wait');
      secs = secs;
    }

    async function renderParts() {
      const fixture = TestBed.createComponent(PartHost);
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      return { fixture, host: fixture.componentInstance, el, svg: () => el.querySelector('svg')! };
    }

    it('draws the part as a muted area under the line, with a legend', async () => {
      const { el } = await renderParts();
      const part = el.querySelector<SVGPathElement>('.tm-chart-part')!;
      expect(part).not.toBeNull();
      expect(part.style.fill).toBe('var(--color-fg-subtle)');
      // Under the line: drawn before it.
      const paths = [...el.querySelectorAll('path')].map((p) => p.getAttribute('class'));
      expect(paths).toEqual(['tm-chart-area', 'tm-chart-part', 'tm-chart-line']);
      expect(el.querySelectorAll('.tm-chart-line').length).toBe(1);
      const legend = [...el.querySelectorAll('ul[aria-hidden="true"] li')].map((li) => li.textContent!.trim());
      expect(legend).toEqual(['Duration', 'Retry wait']);
    });

    it('adds the part to the readout when the point has one', async () => {
      const { fixture, svg } = await renderParts();
      const key = (k: string) => svg().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      key('ArrowLeft'); // latest point: no part
      await fixture.whenStable();
      expect(tip()!.textContent).toContain('5 s');
      expect(tip()!.textContent).toContain('Duration');
      expect(tip()!.textContent).not.toContain('Retry wait');

      key('ArrowLeft');
      await fixture.whenStable();
      expect(tip()!.textContent).toContain('30 s');
      expect(tip()!.textContent).toContain('26 s');
      expect(tip()!.textContent).toContain('Retry wait');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await fixture.whenStable();
    });

    it('gives the part a column in the data table', async () => {
      const { el } = await renderParts();
      const head = [...el.querySelectorAll('.sr-only thead th')].map((th) => th.textContent);
      expect(head).toEqual(['Date', 'Duration', 'Retry wait']);
      const rows = [...el.querySelectorAll('.sr-only tbody tr')].map((r) => r.textContent);
      expect(rows).toEqual(['1 Oct4 s0 s', '8 Oct30 s26 s', '15 Oct5 s0 s']);
    });

    it('renders as a single series without partLabel or without any part', async () => {
      const { fixture, host, el } = await renderParts();
      const single = () => {
        expect(el.querySelector('.tm-chart-part')).toBeNull();
        expect(el.querySelector('ul')).toBeNull();
        const head = [...el.querySelectorAll('.sr-only thead th')].map((th) => th.textContent);
        expect(head).toEqual(['Date', 'Value']);
      };
      host.partLabel.set(undefined);
      await fixture.whenStable();
      single();

      host.partLabel.set('Retry wait');
      host.points.update((ps) => ps.map(({ part: _, ...p }) => p));
      await fixture.whenStable();
      single();
    });
  });
});
