'use client'

// The ONE chart-library importer for Insights. Consumes a lib-agnostic
// VizChartSpec (built by @beaconhs/analytics, chart-library free) and draws it
// with @mantine/charts (ADR 0015). Types-only import of the spec keeps the
// analytics engine out of the client bundle.

import { BarChart, CompositeChart, FunnelChart, GaugeChart, PieChart } from '@mantine/charts'
import type { VizChartSpec } from '@beaconhs/analytics'
import { useIntlLocale } from '@/i18n/use-intl-locale'

const PALETTE = [
  '#0f766e',
  '#2dd4bf',
  '#f59e0b',
  '#f43f5e',
  '#6366f1',
  '#84cc16',
  '#f97316',
  '#06b6d4',
  '#a855f7',
]
const colorAt = (i: number) => PALETTE[i % PALETTE.length]!

// Pie and funnel charts have a fixed pixel size by default; this fills the card.
const FILL = { '--chart-size': '100%' } as React.CSSProperties

// Recharts legends cannot page, so a long one scrolls instead of covering the plot.
const LEGEND = {
  verticalAlign: 'bottom' as const,
  wrapperStyle: { maxHeight: 72, overflowY: 'auto' as const },
}

function isBarOnly(spec: VizChartSpec): boolean {
  const fallback = spec.cartesianType === 'line' || spec.cartesianType === 'area' ? 'line' : 'bar'
  return spec.kind === 'cartesian' && spec.series.every((s) => (s.type ?? fallback) === 'bar')
}

/** One row per category. Series are keyed by position, since labels may contain dots. */
export function chartRows(spec: VizChartSpec): Record<string, unknown>[] {
  const first = spec.series[0]
  // Per-category colours apply to single-series bar charts only.
  const colored = isBarOnly(spec) && (first?.pointColors != null || spec.colorByPoint === true)
  return spec.xLabels.map((x, i) => {
    const row: Record<string, unknown> = { x }
    spec.series.forEach((s, n) => {
      row[`s${n}`] = s.data[i] ?? null
    })
    if (colored) row.color = first?.pointColors?.[i] ?? colorAt(i)
    return row
  })
}

/** Pie and funnel slices, coloured by position. */
export function chartSlices(spec: VizChartSpec) {
  return spec.xLabels.map((name, i) => ({
    key: i,
    name,
    value: spec.series[0]?.data[i] ?? 0,
    color: colorAt(i),
  }))
}

function truncate(max: number) {
  return (value: unknown) => {
    const text = String(value)
    return text.length > max ? `${text.slice(0, max - 1)}…` : text
  }
}

export function VizChart({
  spec,
  donut = false,
}: {
  spec: VizChartSpec
  /** Pie family: render with a hollow centre (the 'donut' viz type). */
  donut?: boolean
}) {
  const intlTag = useIntlLocale()
  const format = (value: number) => value.toLocaleString(intlTag)

  return <div className="h-full min-h-0 w-full">{draw(spec, donut, format)}</div>
}

function draw(spec: VizChartSpec, donut: boolean, format: (value: number) => string) {
  if (spec.kind === 'pie') {
    return (
      <PieChart
        data={chartSlices(spec)}
        h="100%"
        w="100%"
        style={FILL}
        withTooltip
        withLegend
        legendProps={LEGEND}
        tooltipDataSource="segment"
        valueFormatter={format}
        pieProps={{
          innerRadius: donut ? '52%' : 0,
          outerRadius: donut ? '78%' : '74%',
          cornerRadius: 4,
        }}
      />
    )
  }

  if (spec.kind === 'funnel') {
    return (
      <FunnelChart
        data={chartSlices(spec).sort((a, b) => b.value - a.value)}
        h="100%"
        w="100%"
        style={FILL}
        withLegend
        legendProps={LEGEND}
        withLabels
        labelsPosition="inside"
        tooltipDataSource="segment"
        valueFormatter={format}
      />
    )
  }

  if (spec.kind === 'gauge') {
    const g = spec.gauge ?? { value: 0, min: 0, max: 100 }
    // The value is drawn outside the SVG: WebKit misplaces HTML inside a scaled foreignObject.
    return (
      <div className="relative h-full">
        <GaugeChart
          value={g.value}
          min={g.min}
          max={g.max}
          thickness={14}
          filledColor={PALETTE[0]}
          valueFormatter={format}
          label=""
          aria-label={format(g.value)}
          style={{ width: '100%', height: '100%' }}
        />
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold">{format(g.value)}</span>
          <span className="text-xs text-slate-500">
            {format(g.min)} – {format(g.max)}
          </span>
        </div>
      </div>
    )
  }

  const data = chartRows(spec)
  const series = spec.series.map((s, i) => ({
    name: `s${i}`,
    label: s.name,
    color: colorAt(i),
    stackId: spec.stacked ? 'total' : undefined,
    yAxisId: s.yAxisIndex === 1 ? 'right' : undefined,
  }))
  const horizontal = spec.orientation === 'horizontal'
  const crowded = !horizontal && spec.xLabels.length > 8
  const shared = {
    data,
    dataKey: 'x',
    h: '100%',
    valueFormatter: format,
    withLegend: spec.series.length > 1,
    legendProps: LEGEND,
    xAxisProps: crowded
      ? {
          angle: -35,
          textAnchor: 'end' as const,
          // Mantine's default tick sets `transform`, which would cancel the rotation.
          tick: { fontSize: 12, fill: 'currentColor' },
          height: 64,
          padding: { left: 32 },
          minTickGap: 0,
          tickFormatter: truncate(14),
        }
      : undefined,
    yAxisProps: horizontal
      ? { width: 'auto' as const, minTickGap: 0, tickFormatter: truncate(22) }
      : { width: 'auto' as const },
    referenceLines: spec.markLines?.map((m) => ({ y: m.y, label: m.label, color: '#f43f5e' })),
  }

  if (isBarOnly(spec)) {
    return (
      <BarChart
        {...shared}
        series={series}
        orientation={horizontal ? 'vertical' : 'horizontal'}
        gridAxis={horizontal ? 'y' : 'x'}
        maxBarWidth={horizontal ? 16 : 26}
        barProps={{ radius: spec.stacked ? 0 : 3 }}
        withBarValueLabel={spec.showValues}
        // Room for the value printed past the end of the longest bar.
        barChartProps={
          spec.showValues ? { margin: horizontal ? { right: 48 } : { top: 20 } } : undefined
        }
      />
    )
  }

  const scatter = spec.kind === 'scatter'
  return (
    <CompositeChart
      {...shared}
      series={series.map((s, i) => ({
        ...s,
        type: scatter
          ? ('line' as const)
          : spec.series[i]!.areaStyle
            ? ('area' as const)
            : (spec.series[i]!.type ?? ('line' as const)),
      }))}
      // A missing value is a gap, not a line drawn across it.
      connectNulls={false}
      withRightYAxis={spec.secondaryY}
      rightYAxisProps={{ width: 'auto' }}
      maxBarWidth={26}
      barProps={{ radius: 3 }}
      // A scatter plot is a line chart with the line itself hidden.
      strokeWidth={scatter ? 0 : 2}
      withBarValueLabel={spec.showValues}
      composedChartProps={spec.showValues ? { margin: { top: 20 } } : undefined}
      dotProps={scatter ? { r: 4 } : undefined}
    />
  )
}
