import { useState } from "react";
import { bomCount } from "./format";
import { request, type Row } from "../../api";
import { ErrorBox, Panel } from "../../components/common";

export function QuoteBom({
  quote,
  editable,
  onUpdate,
  onBusy,
}: {
  quote: Row;
  editable: boolean;
  onUpdate: (quote: Row) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<Row[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function process(save: boolean) {
    if (!file) return;
    const data = new FormData();
    data.append("file", file);
    if (save) {
      const entries = Object.entries(mapping).filter(
        ([, value]) => value !== "",
      );
      data.append(
        "sheet_map",
        JSON.stringify(
          Object.fromEntries(
            entries.map(([sheet, value]) => [
              sheet,
              value === "project" ? null : Number(value),
            ]),
          ),
        ),
      );
    }
    setBusy(true);
    onBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await request<Row>(
        `/quotes/${quote.id}/bom`,
        "POST",
        data,
      );
      if (save) {
        setMessage(`BOM ${response.rows}행을 저장했습니다.`);
        setSheets([]);
        onUpdate(await request<Row>(`/quotes/${quote.id}`));
      } else {
        setSheets(response.sheets);
        setMapping(
          Object.fromEntries(
            response.sheets.map((row: Row) => [row.name, "project"]),
          ),
        );
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <Panel title="구매 BOM">
      <div className="padded">
        <p>
          {quote.bom?.state
            ? bomCount(quote.bom.rows, quote.bom.state)
            : quote.bom?.rows
              ? `등록 ${quote.bom.rows}행 · ${quote.bom.sheets.join(", ")}`
              : "등록된 BOM이 없습니다."}
        </p>
        {!quote.id ? (
          <p>초안을 저장한 후 Excel 시트를 품목에 연결할 수 있습니다.</p>
        ) : !editable ? (
          <p>저장된 초안에서 BOM을 연결할 수 있습니다.</p>
        ) : (
          <>
            <label className="field">
              <span>구매 BOM Excel</span>
              <input
                type="file"
                accept=".xlsx"
                disabled={busy}
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setSheets([]);
                  setMessage("");
                  setError("");
                }}
              />
            </label>
            <button
              type="button"
              className="secondary"
              disabled={!file || busy}
              onClick={() => process(false)}
            >
              시트 확인
            </button>
            {sheets.map((sheet) => (
              <label key={sheet.name} className="field">
                <span>
                  {sheet.name} · {sheet.rows}행
                </span>
                <select
                  disabled={busy}
                  value={mapping[sheet.name]}
                  onChange={(e) =>
                    setMapping({ ...mapping, [sheet.name]: e.target.value })
                  }
                >
                  <option value="project">프로젝트 공통</option>
                  <option value="">가져오기 제외</option>
                  {quote.items.map((item: Row, index: number) => (
                    <option key={index} value={index + 1}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {sheets.length > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={busy || !Object.values(mapping).some(Boolean)}
                onClick={() => process(true)}
              >
                {quote.bom?.rows ? "기존 BOM 교체" : "BOM 연결"}
              </button>
            )}
          </>
        )}
        {message && <p role="status">{message}</p>}
        <ErrorBox message={error} />
      </div>
    </Panel>
  );
}
