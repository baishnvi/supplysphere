const startedAt = Date.now();

interface MetricKey {
  method: string;
  route: string;
  status: number;
}

const requestCounters = new Map<string, number>();

function keyOf(metric: MetricKey): string {
  return `${metric.method}|${metric.route}|${metric.status}`;
}

export function recordRequest(method: string, route: string, status: number, durationMs: number): void {
  const key = keyOf({ method, route, status });
  requestCounters.set(key, (requestCounters.get(key) ?? 0) + 1);
  histogram.observe(durationMs);
}

class SimpleHistogram {
  private data: number[] = [];

  observe(value: number): void {
    this.data.push(value);
    if (this.data.length > 1000) this.data.shift();
  }

  render(name: string): string {
    const buckets = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
    let lines = `# HELP ${name} Request duration in milliseconds\n# TYPE ${name} histogram\n`;
    for (const bucket of buckets) {
      const count = this.data.filter((value) => value <= bucket).length;
      lines += `${name}_bucket{le="${bucket}"} ${count}\n`;
    }
    lines += `${name}_bucket{le="+Inf"} ${this.data.length}\n`;
    const sum = this.data.reduce((total, value) => total + value, 0);
    lines += `${name}_sum ${sum}\n${name}_count ${this.data.length}\n`;
    return lines;
  }
}

const histogram = new SimpleHistogram();

export function metricsText(): string {
  let output = `# HELP supplysphere_uptime_seconds Process uptime in seconds\n# TYPE supplysphere_uptime_seconds gauge\n`;
  output += `supplysphere_uptime_seconds ${(Date.now() - startedAt) / 1000}\n`;
  output += `# HELP supplysphere_http_requests_total HTTP requests by method, route and status\n`;
  output += `# TYPE supplysphere_http_requests_total counter\n`;
  for (const [key, count] of requestCounters.entries()) {
    const [method, route, status] = key.split('|');
    output += `supplysphere_http_requests_total{method="${method}",route="${route}",status="${status}"} ${count}\n`;
  }
  output += histogram.render('supplysphere_http_request_duration_ms');
  output += `# HELP supplysphere_process_resident_memory_bytes Resident memory\n# TYPE supplysphere_process_resident_memory_bytes gauge\n`;
  output += `supplysphere_process_resident_memory_bytes ${process.memoryUsage().rss}\n`;
  return output;
}
