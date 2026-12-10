import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Badge, ErrorBox } from "../../components/common";
import { day } from "../../api";
import {
  activeFilter,
  appliedFilter,
  dateFormat,
  Field,
  formText,
  MasterForm,
  MasterFrame,
  optionalText,
  Status,
  useMaster,
  type Revision,
} from "./shared";

type Quality = Revision & {
  name: string;
  product_code: string | null;
  unit: string | null;
  lower: number | null;
  upper: number | null;
  judgment_type: string;
  valid_from: string;
  valid_to: string | null;
};

const judgments = {
  numeric: "수치 범위",
  visual: "육안 검사",
  pass_fail: "합격·불합격",
};
const dateLabel = (date: string) =>
  dateFormat.format(new Date(`${date}T00:00:00+09:00`));

export function QualityStandards({ admin }: { admin: boolean }) {
  const master = useMaster<Quality>("quality");
  const [params, setParams] = useSearchParams();
  const [retire, setRetire] = useState<number | null>(null);
  const row = master.editing;
  function submit(data: FormData) {
    const lower = optionalText(data, "lower");
    const upper = optionalText(data, "upper");
    void master.save(
      {
        code: formText(data, "code"),
        name: formText(data, "name"),
        product_code: optionalText(data, "product_code"),
        unit: optionalText(data, "unit"),
        lower: lower === null ? null : Number(lower),
        upper: upper === null ? null : Number(upper),
        judgment_type: formText(data, "judgment_type"),
        valid_from: formText(data, "valid_from"),
        valid_to: optionalText(data, "valid_to"),
      },
      "품질기준을 저장했습니다.",
    );
  }
  return (
    <MasterFrame
      master={master}
      title="품질기준 관리"
      description="제품과 시험 항목별 판정 범위를 관리하고 개정 이력을 확인합니다."
      admin={admin}
      syntheticSelect
      overview={
        <div className="quality-overview">
          <div>
            <span>조회 조건에 맞는 개정 기록</span>
            <strong>
              {master.loading ? "—" : (master.data?.total ?? "—")}
              <small>건</small>
            </strong>
            <p>
              {params.get("applied_on")
                ? `${params.get("applied_on")}에 적용되는 개정을 조회합니다.`
                : "전체 개정 이력입니다. 최신 개정이 오늘 적용되는 기준과 다를 수 있습니다."}
            </p>
          </div>
          <section>
            <h3>검사일에 맞는 기준부터 확인하세요</h3>
            <p>
              오늘 적용 기준은 유효기간과 활성 상태를 함께 확인합니다. 과거
              검사에는 당시 적용일을 지정하세요.
            </p>
            <div className="actions">
              <button
                className="secondary"
                onClick={() => {
                  const n = new URLSearchParams(params);
                  n.set("applied_on", day());
                  n.delete("active");
                  n.delete("page");
                  setParams(n);
                }}
              >
                오늘 적용 기준
              </button>
              <button
                className="subtle"
                onClick={() => {
                  const n = new URLSearchParams(params);
                  n.delete("applied_on");
                  n.delete("active");
                  n.delete("page");
                  setParams(n);
                }}
              >
                전체 개정 이력
              </button>
              <button className="subtle" onClick={() => setParams({})}>
                필터 초기화
              </button>
              {admin && (
                <Link to="/system/logs?kind=security&action=master.">
                  기준정보 변경 이력
                </Link>
              )}
            </div>
          </section>
        </div>
      }
      filters={[
        { key: "code", label: "기준 코드 (정확히 일치)" },
        { key: "product_code", label: "제품 코드" },
        { key: "name", label: "시험 항목" },
        appliedFilter,
        activeFilter,
      ]}
      form={
        <QualityEditor
          key={row?.id ?? "new"}
          row={row}
          submit={submit}
          busy={master.busy}
          close={() => master.open(undefined)}
        />
      }
    >
      <div className="panel table-wrap">
        <table>
          <caption>품질기준 개정 이력</caption>
          <thead>
            <tr>
              <th scope="col">시험 항목</th>
              <th scope="col">제품</th>
              <th scope="col">판정 방식</th>
              <th scope="col">허용 범위 · 간이 확인</th>
              <th scope="col">유효기간</th>
              <th scope="col">개정·상태</th>
              {admin && <th scope="col">관리</th>}
            </tr>
          </thead>
          <tbody>
            {master.data?.items.map((item) => (
              <tr key={item.id}>
                <th scope="row">
                  {item.name}
                  <br />
                  <small>{item.code}</small>
                </th>
                <td>{item.product_code ?? "공통"}</td>
                <td>
                  {judgments[item.judgment_type as keyof typeof judgments] ??
                    item.judgment_type}
                </td>
                <td>
                  <strong>{rangeText(item)}</strong>
                  <RangeCheck row={item} />
                </td>
                <td>
                  {dateLabel(item.valid_from)} ~{" "}
                  {item.valid_to ? dateLabel(item.valid_to) : "종료일 없음"}
                </td>
                <td>
                  <span>개정 {item.revision} </span>
                  <Badge value={item.is_current ? "최신 개정" : "과거 개정"} />
                  <Status row={item} />
                  <br />
                  <small>승인 {item.approved_by}</small>
                </td>
                {admin && (
                  <td>
                    <div className="actions">
                      {item.is_current && (
                        <>
                          <button
                            className="secondary"
                            disabled={master.busy}
                            onClick={() => master.open(item)}
                          >
                            개정
                          </button>
                          {item.active && (
                            <button
                              className="secondary"
                              disabled={master.busy}
                              onClick={() => setRetire(item.id)}
                            >
                              비활성화
                            </button>
                          )}
                        </>
                      )}
                      {retire === item.id && (
                        <div className="quality-retire">
                          <p>
                            {item.code} 개정 {item.revision}을 비활성화합니다.
                            해당 기준의 향후 적용에 영향을 주며 기존 개정 기록은
                            유지됩니다.
                          </p>
                          <button
                            disabled={master.busy}
                            onClick={async () => {
                              await master.act(
                                item,
                                "deactivate",
                                "품질기준을 비활성화했습니다.",
                              );
                              setRetire(null);
                            }}
                          >
                            비활성화 실행
                          </button>
                          <button
                            className="subtle"
                            disabled={master.busy}
                            onClick={() => setRetire(null)}
                          >
                            취소
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </MasterFrame>
  );
}

function rangeText(
  row: Pick<Quality, "judgment_type" | "lower" | "upper" | "unit">,
) {
  if (row.judgment_type !== "numeric") return "수치 판정 대상 아님";
  if (row.lower == null && row.upper == null) return "범위 미지정";
  const unit = row.unit ? ` ${row.unit}` : "";
  return row.lower == null
    ? `${row.upper}${unit} 이하`
    : row.upper == null
      ? `${row.lower}${unit} 이상`
      : `${row.lower} ~ ${row.upper}${unit} (경계 포함)`;
}
function RangeCheck({ row }: { row: Quality }) {
  const [value, setValue] = useState("");
  if (
    row.judgment_type !== "numeric" ||
    (row.lower == null && row.upper == null)
  )
    return null;
  const number = Number(value);
  const inside =
    (row.lower == null || number >= row.lower) &&
    (row.upper == null || number <= row.upper);
  return (
    <details className="quality-check">
      <summary>측정값으로 범위 확인</summary>
      <label className="field">
        측정값 · {row.code} 개정 {row.revision}
        <input
          type="number"
          step="any"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {value !== "" && Number.isFinite(number) && (
        <p role="status" className={inside ? "quality-in" : "quality-out"}>
          {inside ? "설정 범위 안" : "설정 범위 밖"} · {number} {row.unit}
        </p>
      )}
      <small>
        허용 범위만 비교합니다. 실제 검사 결과는 저장하지 않으며 유효기간과 적용
        개정은 별도로 확인하세요.
      </small>
    </details>
  );
}
function QualityEditor({
  row,
  submit,
  busy,
  close,
}: {
  row: Quality | null | undefined;
  submit: (data: FormData) => void;
  busy: boolean;
  close: () => void;
}) {
  const [kind, setKind] = useState(row?.judgment_type ?? "numeric");
  const [lower, setLower] = useState(
    row?.lower == null ? "" : String(row.lower),
  );
  const [upper, setUpper] = useState(
    row?.upper == null ? "" : String(row.upper),
  );
  const [unit, setUnit] = useState(row?.unit ?? "");
  const [start, setStart] = useState(row?.valid_from ?? day());
  const [end, setEnd] = useState(row?.valid_to ?? "");
  const [error, setError] = useState("");
  return (
    <MasterForm
      title={row ? `${row.code} 개정` : "품질기준 등록"}
      busy={busy}
      close={close}
      submitLabel="저장·적용"
      submit={(data) => {
        setError("");
        if (kind === "numeric" && lower === "" && upper === "") {
          setError("수치 범위는 하한 또는 상한을 하나 이상 입력하세요.");
          return;
        }
        if (
          kind === "numeric" &&
          lower !== "" &&
          upper !== "" &&
          Number(lower) > Number(upper)
        ) {
          setError("하한은 상한보다 클 수 없습니다.");
          return;
        }
        if (end && end < start) {
          setError("유효 종료일은 시작일보다 빠를 수 없습니다.");
          return;
        }
        if (kind !== "numeric") {
          data.set("lower", "");
          data.set("upper", "");
        }
        submit(data);
      }}
    >
      <div className="quality-editor-note">
        <strong>
          {row
            ? `개정 ${row.revision} → 개정 ${row.revision + 1}`
            : "새 검사 기준 등록"}
        </strong>
        <p>
          {row
            ? "기존 개정의 내용은 유지하고 새 개정을 등록합니다."
            : "제품 코드를 비워두면 공통 기준으로 등록됩니다."}{" "}
          저장 시 승인 기준으로 등록되며 유효기간에 따라 적용됩니다.
        </p>
      </div>
      <div className="master-fields">
        <Field
          name="code"
          label="기준 코드"
          value={row?.code}
          readOnly={!!row}
          required
        />
        <Field
          name="name"
          label="시험 항목"
          value={row?.name}
          required
          maxLength={200}
        />
        <Field
          name="product_code"
          label="제품 코드"
          value={row?.product_code}
        />
        <label className="field">
          판정 방식
          <select
            name="judgment_type"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {row && !(row.judgment_type in judgments) && (
              <option>{row.judgment_type}</option>
            )}
            {Object.entries(judgments).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          단위
          <input
            name="unit"
            value={unit}
            maxLength={80}
            placeholder="예: mm, N·m, ℃"
            onChange={(e) => setUnit(e.target.value)}
          />
        </label>
        {kind === "numeric" && (
          <>
            <label className="field">
              하한
              <input
                name="lower"
                type="number"
                step="any"
                value={lower}
                onChange={(e) => setLower(e.target.value)}
              />
            </label>
            <label className="field">
              상한
              <input
                name="upper"
                type="number"
                step="any"
                value={upper}
                onChange={(e) => setUpper(e.target.value)}
              />
            </label>
          </>
        )}
        <label className="field">
          유효 시작일
          <input
            name="valid_from"
            type="date"
            value={start}
            required
            max={end || undefined}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label className="field">
          유효 종료일
          <input
            name="valid_to"
            type="date"
            value={end}
            min={start}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      <div className="quality-editor-preview">
        <h3>저장할 기준 확인</h3>
        <p>
          {rangeText({
            judgment_type: kind,
            lower: lower === "" ? null : Number(lower),
            upper: upper === "" ? null : Number(upper),
            unit,
          })}
        </p>
        <p>
          {start || "시작일 미입력"} ~ {end || "종료일 없음"}
        </p>
        <small>
          {kind === "numeric"
            ? "하한·상한 중 하나만 입력하면 한쪽 방향으로 제한합니다."
            : "육안·합격/불합격 방식은 숫자 범위를 저장하지 않습니다. 시험 항목에 검사 내용을 명확히 적으세요."}
        </small>
      </div>
      <ErrorBox message={error} />
    </MasterForm>
  );
}
