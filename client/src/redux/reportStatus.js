// Tracks the requests that make up one report, so the report screen can show
// progress and failures instead of waiting forever.
export const REPORT_SECTION_COUNT = 14;
export const REPORT_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

const REPORT_URL =
  /(latlong|users)\/(count_|all_years_count|percentage_|pertcentage_|water_bird|seasonal_chart|hotspot_area|complete_List|effortsDetails|soibConcern)/;

const listeners = new Set();
let run = new AbortController();
let status = { done: 0, failed: 0 };

const setStatus = (next) => {
  status = next;
  listeners.forEach((listener) => listener());
};

export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getReportStatus = () => status;

// Start of a new report (or leaving one): cancel whatever is still in flight.
export const resetReportStatus = () => {
  run.abort();
  run = new AbortController();
  setStatus({ done: 0, failed: 0 });
};

export const trackReportRequests = (api) => {
  api.interceptors.request.use((config) => {
    if (!REPORT_URL.test(config.url)) return config;
    return {
      ...config,
      timeout: REPORT_REQUEST_TIMEOUT_MS,
      signal: run.signal,
      reportRun: run,
    };
  });

  const record = (config, key) => {
    // Ignore requests that belong to an earlier, cancelled report
    if (config?.reportRun !== run) return;
    setStatus({ ...status, [key]: status[key] + 1 });
  };

  api.interceptors.response.use(
    (response) => {
      record(response.config, "done");
      return response;
    },
    (error) => {
      record(error.config, "failed");
      return Promise.reject(error);
    }
  );
};
