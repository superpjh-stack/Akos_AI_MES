import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  activeFilter,
  formText,
  MasterForm,
  MasterFrame,
  optionalText,
  Status,
  useMaster,
  type MasterRow,
} from "./shared";

type Code = MasterRow & {
  group: string;
  label: string;
  specification: string | null;
  unit: string | null;
};

const groups = { item: "품목", process: "공정", equipment: "설비" };
const examples: Record<
  string,
  {
    code: string;
    name: string;
    description: string;
    spec: string;
    unit: string;
  }
> = {
  item: {
    code: "PART-001",
    name: "서보 모터",
    description: "품목의 명칭·규격·관리 단위를 일관되게 관리합니다.",
    spec: "750W / 정격 회전수 3,000rpm",
    unit: "EA",
  },
  process: {
    code: "ASSEMBLY",
    name: "기계 조립",
    description: "작업을 구분하는 공정 이름과 조건을 관리합니다.",
    spec: "프레임 조립 및 체결",
    unit: "공정에 맞는 단위",
  },
  equipment: {
    code: "EQ-001",
    name: "1호 조립 설비",
    description: "현장에서 구분해 사용할 설비 식별값을 관리합니다.",
    spec: "조립라인 / 1공장",
    unit: "대",
  },
};

export function MasterCodes({ admin }: { admin: boolean }) {
  const master = useMaster<Code>("codes");
  const row = master.editing;
  const [params, setParams] = useSearchParams();
  const [retire, setRetire] = useState<number | null>(null);
  function submit(data: FormData) {
    void master.save(
      {
        group: formText(data, "group"),
        code: formText(data, "code"),
        label: formText(data, "label"),
        specification: optionalText(data, "specification"),
        unit: optionalText(data, "unit"),
        active: formText(data, "active") === "true",
      },
      "코드를 저장했습니다.",
    );
  }
  return (
    <MasterFrame
      master={master}
      title="코드 관리"
      description="품목·공정·설비 코드와 규격, 단위를 관리합니다."
      admin={admin}
      syntheticSelect
      overview={
        <>
          <section className="code-groups" aria-label="종류별 코드 찾기">
            {Object.entries(groups).map(([key, label]) => (
              <button
                key={key}
                className="code-group-card"
                aria-pressed={params.get("group") === key}
                onClick={() => master.filter("group", key)}
              >
                <strong>{label} 코드</strong>
                <span>{examples[key].description}</span>
                <small>
                  예: {examples[key].code} · {examples[key].name}
                </small>
              </button>
            ))}
          </section>
          <div className="code-toolbar">
            <strong>
              조회 결과 {master.loading ? "—" : (master.data?.total ?? "—")}건
            </strong>
            <span>활성 코드는 신규 업무 선택 목록에 사용됩니다.</span>
            <button className="subtle" onClick={() => setParams({})}>
              필터 초기화
            </button>
            {admin && (
              <Link to="/system/logs?kind=security&action=master.">
                기준정보 변경 이력
              </Link>
            )}
          </div>
        </>
      }
      filters={[
        { key: "name", label: "코드·명칭·규격 검색" },
        { key: "group", label: "코드 종류", options: Object.entries(groups) },
        activeFilter,
      ]}
      form={
        <CodeEditor
          key={row?.id ?? "new"}
          row={row}
          initialGroup={master.params.get("group") ?? "item"}
          busy={master.busy}
          submit={submit}
          close={() => master.open(undefined)}
        />
      }
    >
      <div className="panel table-wrap">
        <table>
          <caption>종류별 기준 코드 목록</caption>
          <thead>
            <tr>
              <th scope="col">종류</th>
              <th scope="col">코드</th>
              <th scope="col">명칭</th>
              <th scope="col">규격</th>
              <th scope="col">단위</th>
              <th scope="col">상태</th>
              {admin && <th scope="col">관리</th>}
            </tr>
          </thead>
          <tbody>
            {master.data?.items.map((item) => (
              <tr key={item.id}>
                <td>
                  {groups[item.group as keyof typeof groups] ?? item.group}
                </td>
                <th scope="row">
                  <span className="code-id">{item.code}</span>
                </th>
                <td>{item.label}</td>
                <td className="code-spec">
                  {item.specification || "규격 미등록"}
                </td>
                <td>{item.unit ?? "—"}</td>
                <td>
                  <Status row={item} />
                </td>
                {admin && (
                  <td>
                    <div className="actions">
                      <button
                        className="secondary"
                        disabled={master.busy}
                        onClick={() => master.open(item)}
                      >
                        수정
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
                      {retire === item.id && (
                        <div className="quality-retire">
                          <strong>
                            {item.label} · {item.code}
                          </strong>
                          <p>
                            신규 업무의 활성 코드 선택 목록에서 제외합니다. 기존
                            업무 기록은 삭제하지 않습니다.
                          </p>
                          <button
                            disabled={master.busy}
                            onClick={async () => {
                              await master.act(
                                item,
                                "deactivate",
                                "코드를 비활성화했습니다.",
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

function CodeEditor({
  row,
  initialGroup,
  busy,
  submit,
  close,
}: {
  row: Code | null | undefined;
  initialGroup: string;
  busy: boolean;
  submit: (data: FormData) => void;
  close: () => void;
}) {
  const [group, setGroup] = useState(row?.group ?? initialGroup);
  const [code, setCode] = useState(row?.code ?? "");
  const [label, setLabel] = useState(row?.label ?? "");
  const [unit, setUnit] = useState(row?.unit ?? "");
  const [spec, setSpec] = useState(row?.specification ?? "");
  const [active, setActive] = useState(row?.active !== false);
  const example = examples[group] ?? examples.item;
  return (
    <MasterForm
      title={row ? `${row.code} 수정` : "코드 등록"}
      busy={busy}
      submit={submit}
      submitLabel="저장"
      close={close}
    >
      <div className="code-form-note">
        <strong>{row ? "코드 정보 수정" : "새 코드 등록"}</strong>
        <p>
          코드는 같은 종류 안에서 중복될 수 없습니다. 명칭은 현장에서 알아보기
          쉽게 작성하세요.
        </p>
      </div>
      <div className="master-fields">
        <label className="field">
          코드 종류
          <select
            name="group"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            {row && !(row.group in groups) && <option>{row.group}</option>}
            {Object.entries(groups).map(([value, text]) => (
              <option value={value} key={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          코드
          <input
            name="code"
            required
            maxLength={80}
            value={code}
            placeholder={`예: ${example.code}`}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <label className="field">
          명칭
          <input
            name="label"
            required
            maxLength={200}
            value={label}
            placeholder={`예: ${example.name}`}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <label className="field">
          단위
          <input
            name="unit"
            maxLength={80}
            value={unit}
            placeholder={`예: ${example.unit}`}
            onChange={(e) => setUnit(e.target.value)}
          />
        </label>
        <label className="field code-spec-field">
          규격
          <textarea
            name="specification"
            maxLength={4000}
            rows={3}
            value={spec}
            placeholder={`예: ${example.spec}`}
            onChange={(e) => setSpec(e.target.value)}
          />
        </label>
        <label className="field">
          활성 여부
          <select
            name="active"
              aria-label="활성 여부"
            value={String(active)}
            onChange={(e) => setActive(e.target.value === "true")}
          >
            <option value="true">활성</option>
            <option value="false">비활성</option>
          </select>
          <small>비활성 코드는 수정 후 다시 활성화할 수 있습니다.</small>
        </label>
      </div>
      <section className="code-preview" aria-label="저장할 코드 미리보기">
        <span>
          {groups[group as keyof typeof groups] ?? group} ·{" "}
          {active ? "활성" : "비활성"}
        </span>
        <h3>{label.trim() || "명칭을 입력하세요"}</h3>
        <strong>{code.trim() || "코드 미입력"}</strong>
        <p>
          {spec.trim() || "규격 미등록"}
          {unit.trim() ? ` · 단위 ${unit}` : ""}
        </p>
      </section>
      {row && (code !== row.code || group !== row.group) && (
        <p className="notice">
          코드 또는 종류 변경: {row.group} / {row.code} → {group} /{" "}
          {code || "미입력"}. 기존 업무에 기록된 코드 문자열은 자동 변경되지
          않습니다. 기존 기록과 연결에 미치는 영향을 확인하세요.
        </p>
      )}
      {!active && (
        <p className="notice">
          저장하면 신규 업무의 활성 코드 선택 목록에서 제외됩니다. 기존 업무
          기록은 유지됩니다.
        </p>
      )}
    </MasterForm>
  );
}
