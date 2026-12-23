export interface IngestDataset {
  slug: string;
  /** The dataset's ingest rules and scrubbing; absent means the defaults (scrubbing on, no rules). */
  settings?: import("../datasets").DatasetSettings;
}

export interface Entry {
  _timestamp: number;
  _insertId: string;
  _dataset: string;
  _entrypoint?: string;
  _now?: number;
  _source: string | Record<string, unknown>;

  _accountId?: string;
  _provider?: string;
  _account?: string;
  _region?: string;
  _type?: string;
  _fingerprint?: string;
  // The issue an error belongs to, set at ingest (packages/receptors/processor/issues.ts).
  _issueId?: string;
  _requestId?: string;
  _traceId?: string;
  _spanId?: string;
  _parentSpanId?: string;
  _startTimeMs?: number;
  _endTimeMs?: number;
  _service?: string;
  _origin?: string;
  _path?: string;
  _method?: string;
  _logLevel?: string;
  _durationMs?: number;
  _coldStartMs?: number;
  _statusCode?: number;
  _traceDurationMs?: number;
  _error?: string;
  _message?: string;
  _messageField?: string;
  _spanName?: string;
  _cloudService?: string;
  _cost?: string;
  _messageTemplate?: string;
  _messageTemplateParams?: string[];
  _errorTemplate?: string;
  _errorTemplateParams?: string[];
  _url?: string;
  _metricName?: string;
  _stackId?: string;
  _customerSampleInterval?: number;
  _awsService?: string;

  _transactionName?: string;
  _transactionJSON?: string;
  _links?: Array<{
    traceId?: string;
    spanId?: string;
  }>;

  _cpuTimeDurationMs?: number;
  _wallTimeDurationMs?: number;

  "rum.data"?: Record<string, unknown>;
  "rum.requestId"?: string;
  "rum.library"?: string;
  "rum.pageLoadId"?: string;

  [key: string]: unknown;
}

export interface Span extends Entry {
  _traceId: string;
  _spanId: string;
  _startTime: number;
  _endTime: number;
  _parentSpanId?: string;
  _links: Array<{
    traceId: string;
    spanId: string;
  }>;
}

export interface EventSummary {
  _timestamp: number;
  _dataset: string;
  _service: string;
  _requestId: string;
  _insertId: string;
  _traceId: string;
  count: number;
}
