// Tracks uploaded/drawn report requests so the report screen can show
// progress and failures instead of waiting forever.
export const REPORT_SECTION_COUNT = 14;
export const REPORT_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

const REPORT_URL =
  /(latlong|latLong)\/(count_|all_years_count|percentage_|pertcentage_|water_bird|seasonal_chart|hotspot_area|complete_List|effortsDetails|soibConcern)/;

const listeners = new Set();
let status = { done: 0, failed: 0 };
let active = 0;
const waiting = [];
const MAX_PARALLEL_REPORT_REQUESTS = 1;

const setStatus = (next) => {
  status = next;
  listeners.forEach((listener) => listener());
};

export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getReportStatus = () => status;

export const resetReportStatus = () => {
  setStatus({ done: 0, failed: 0 });
};

const acquireSlot = () =>
  new Promise((resolve) => {
    if (active < MAX_PARALLEL_REPORT_REQUESTS) {
      active += 1;
      resolve();
      return;
    }
    waiting.push(resolve);
  });

const releaseSlot = () => {
  const next = waiting.shift();
  if (next) {
    next();
    return;
  }
  active = Math.max(0, active - 1);
};

export const trackReportRequests = (api) => {
  api.interceptors.request.use(async (config) => {
    if (!REPORT_URL.test(config.url || "")) return config;
    await acquireSlot();
    return {
      ...config,
      timeout: REPORT_REQUEST_TIMEOUT_MS,
      reportTracked: true,
    };
  });

  const finish = (config, key) => {
    if (!config?.reportTracked) return;
    releaseSlot();
    setStatus({ ...status, [key]: status[key] + 1 });
  };

  api.interceptors.response.use(
    (response) => {
      finish(response.config, "done");
      return response;
    },
    (error) => {
      finish(error.config, "failed");
      return Promise.reject(error);
    }
  );
};
