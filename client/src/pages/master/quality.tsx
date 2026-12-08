import { Badge } from "../../components/common";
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
      filters={[
        { key: "product_code", label: "제품 코드" },
        { key: "name", label: "시험 항목" },
        appliedFilter,
        activeFilter,
      ]}
      form={
        <MasterForm
          key={row?.id ?? "new"}
          title={row ? `${row.code} 개정` : "품질기준 등록"}
          submit={submit}
          submitLabel="저장·적용"
          close={() => master.open(undefined)}
          busy={master.busy}
        >
          <div className="master-fields">
            <Field
              label="기준 코드"
              name="code"
              value={row?.code}
              readOnly={!!row}
              required
            />
            <Field
              label="시험 항목"
              name="name"
              value={row?.name}
              maxLength={200}
              required
            />
            <Field
              label="제품 코드"
              name="product_code"
              value={row?.product_code}
            />
            <Field label="단위" name="unit" value={row?.unit} />
            <label className="field">
              판정 방식
              <select
                name="judgment_type"
                defaultValue={row?.judgment_type ?? "numeric"}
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
            <Field label="하한" name="lower" type="number" value={row?.lower} />
            <Field label="상한" name="upper" type="number" value={row?.upper} />
            <Field
              label="유효 시작일"
              name="valid_from"
              type="date"
              value={row?.valid_from ?? day()}
              required
            />
            <Field
              label="유효 종료일"
              name="valid_to"
              type="date"
              value={row?.valid_to}
            />
          </div>
        </MasterForm>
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
              <th scope="col">하한</th>
              <th scope="col">상한</th>
              <th scope="col">단위</th>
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
                <td>{item.lower ?? "—"}</td>
                <td>{item.upper ?? "—"}</td>
                <td>{item.unit ?? "—"}</td>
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
                              onClick={() =>
                                void master.act(
                                  item,
                                  "deactivate",
                                  "품질기준을 비활성화했습니다.",
                                )
                              }
                            >
                              비활성화
                            </button>
                          )}
                        </>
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
