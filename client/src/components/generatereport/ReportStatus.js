import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  REPORT_SECTION_COUNT,
  getReportStatus,
  subscribe,
} from "../../redux/reportStatus";

const SLOW_AFTER_MS = 20000;

export const useReportStatus = () =>
  useSyncExternalStore(subscribe, getReportStatus);

function ReportStatus({ onRetry, onBack, isLargeArea }) {
  const { t } = useTranslation();
  const { done, failed } = useReportStatus();
  const [isSlow, setIsSlow] = useState(false);
  const isLoading = failed === 0 && done < REPORT_SECTION_COUNT;

  useEffect(() => {
    if (!isLoading) return undefined;
    setIsSlow(false);
    const timer = setTimeout(() => setIsSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isLoading]);

  if (failed > 0) {
    return (
      <div role="alert" className="m-6 p-4 border-2 border-red-400 rounded bg-red-50 text-center gandhi-family">
        <p className="font-bold text-red-700">{t("reportStatus.failedTitle")}</p>
        <p className="text-gray-700">{t("reportStatus.failedHelp")}</p>
        <div className="mt-3 flex justify-center gap-3">
          <button type="button" onClick={onRetry} className="px-4 py-2 rounded text-white bg-[#9A7269]">
            {t("reportStatus.retry")}
          </button>
          <button type="button" onClick={onBack} className="px-4 py-2 rounded border border-[#9A7269]">
            {t("reportStatus.back")}
          </button>
        </div>
      </div>
    );
  }

  if (!isLoading) return null;

  return (
    <div role="status" className="m-6 text-center gandhi-family text-gray-700">
      <p>{t("reportStatus.progress", { done, total: REPORT_SECTION_COUNT })}</p>
      <progress className="w-2/3 h-2" value={done} max={REPORT_SECTION_COUNT} />
      {isSlow ? (
        <p className="text-sm">{t("reportStatus.slow")}</p>
      ) : (
        isLargeArea && <p className="text-sm">{t("reportStatus.largeArea")}</p>
      )}
    </div>
  );
}

export default ReportStatus;
