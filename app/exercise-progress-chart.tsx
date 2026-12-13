'use client';

import { useChartWidth, weekTickIndices } from './use-chart-layout';
const height = 260;
const margin = { top: 12, right: 24, bottom: 30, left: 56 };

export default function ExerciseProgressChart({
  data,
}: {
  data: {
    week: number;
    maxWeight: number;
    estimatedMax: number;
    timed: boolean;
    longestHold: number;
  }[];
}) {
  const { container, width } = useChartWidth();
  const chartWidth = width - margin.left - margin.right;
  const chartHeight = height - margin.top - margin.bottom;
  const timed = data.at(-1)?.timed;
  const primary = timed ? 'longestHold' : 'maxWeight';
  const describe = (item: (typeof data)[number]) =>
    timed
      ? 'Week ' + item.week + ', longest hold ' + item.longestHold + ' seconds'
      : 'Week ' +
        item.week +
        ', top weight ' +
        item.maxWeight +
        ' kg, estimated one rep max ' +
        item.estimatedMax +
        ' kg';
  const maximum = data.reduce(
    (highest, item) =>
      Math.max(highest, item[primary], timed ? 0 : item.estimatedMax),
    1,
  );
  const roundedMax = Math.ceil(maximum / 10) * 10 || 10;
  const xFor = (index: number) =>
    margin.left +
    (data.length <= 1
      ? chartWidth / 2
      : (index / (data.length - 1)) * chartWidth);
  const yFor = (value: number) =>
    margin.top + chartHeight - (Math.max(0, value) / roundedMax) * chartHeight;
  const pointsFor = (key: 'maxWeight' | 'estimatedMax' | 'longestHold') =>
    data.map((item, index) => `${xFor(index)},${yFor(item[key])}`).join(' ');
  const weekTicks = weekTickIndices(data.length, chartWidth);
  const gridValues = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div ref={container} className="w-full min-w-0">
      <div
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        <span className="flex items-center gap-1.5">
          <span className="w-5 border-t-2 border-[var(--chart-1)]" />{' '}
          {timed ? 'Longest hold' : 'Top weight'}
        </span>
        {!timed && (
          <span className="flex items-center gap-1.5">
            <span className="w-5 border-t-2 border-dashed border-[var(--chart-4)]" />{' '}
            Est. 1RM
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        aria-labelledby="exercise-progress-title exercise-progress-description"
        className="block h-[260px] w-full overflow-visible font-sans"
      >
        <title id="exercise-progress-title">Exercise progress</title>
        <desc id="exercise-progress-description">
          {data.length
            ? data.map(describe).join('. ')
            : 'No exercise progress has been recorded yet.'}
        </desc>
        {gridValues.map((ratio) => {
          const y = margin.top + chartHeight * (1 - ratio);
          return (
            <g key={ratio} aria-hidden="true">
              <line
                x1={margin.left}
                x2={width - margin.right}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="3 4"
                opacity="0.72"
              />
              <text
                x={margin.left - 9}
                y={y + 4}
                textAnchor="end"
                fill="var(--muted-foreground)"
                fontSize="12"
              >
                {Math.round(roundedMax * ratio)} {timed ? 's' : 'kg'}
              </text>
            </g>
          );
        })}
        {data.length > 0 && (
          <>
            <polyline
              points={pointsFor(primary)}
              fill="none"
              stroke="var(--chart-1)"
              strokeWidth="3"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {!timed && (
              <polyline
                points={pointsFor('estimatedMax')}
                fill="none"
                stroke="var(--chart-4)"
                strokeWidth="2"
                strokeDasharray="5 4"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
          </>
        )}
        {data.map((item, index) => (
          <g key={item.week} tabIndex={0} aria-label={describe(item)}>
            <title>{describe(item)}</title>
            <circle
              cx={xFor(index)}
              cy={yFor(item[primary])}
              r="4"
              fill="var(--chart-1)"
            />
            {!timed && (
              <circle
                cx={xFor(index)}
                cy={yFor(item.estimatedMax)}
                r="3"
                fill="var(--chart-4)"
              />
            )}
            {weekTicks.has(index) && (
              <text
                x={xFor(index)}
                y={height - 10}
                textAnchor="middle"
                fill="var(--muted-foreground)"
                fontSize="12"
              >
                W{item.week}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}
