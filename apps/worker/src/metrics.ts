const counters = new Map<string, number>();
const startedAt = Date.now();
const durationBuckets = [50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000];
const durationCounts = new Map<number, number>();
let durationTotal = 0;
let durationCount = 0;

export const metrics = {
  increment(name: string, value = 1): void {
    counters.set(name, (counters.get(name) ?? 0) + value);
  },
  observeDuration(ms: number): void {
    durationTotal += ms;
    durationCount += 1;
    for (const bucket of durationBuckets) {
      if (ms <= bucket) {
        durationCounts.set(bucket, (durationCounts.get(bucket) ?? 0) + 1);
      }
    }
  },
  render(): string {
    const lines: string[] = [];
    lines.push('# HELP supplysphere_worker_uptime_seconds Worker uptime in seconds');
    lines.push('# TYPE supplysphere_worker_uptime_seconds gauge');
    lines.push(`supplysphere_worker_uptime_seconds ${((Date.now() - startedAt) / 1000).toFixed(0)}`);
    lines.push('# HELP supplysphere_worker_events_total Worker counters');
    lines.push('# TYPE supplysphere_worker_events_total counter');
    for (const [name, value] of counters) {
      lines.push(`supplysphere_worker_events_total{event="${name}"} ${value}`);
    }
    lines.push('# HELP supplysphere_job_duration_ms Job execution duration');
    lines.push('# TYPE supplysphere_job_duration_ms histogram');
    let cumulative = 0;
    for (const bucket of durationBuckets) {
      cumulative = durationCounts.get(bucket) ?? cumulative;
      lines.push(`supplysphere_job_duration_ms_bucket{le="${bucket}"} ${cumulative}`);
    }
    lines.push(`supplysphere_job_duration_ms_bucket{le="+Inf"} ${durationCount}`);
    lines.push(`supplysphere_job_duration_ms_sum ${durationTotal}`);
    lines.push(`supplysphere_job_duration_ms_count ${durationCount}`);
    return `${lines.join('\n')}\n`;
  },
};
