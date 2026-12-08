import {
  activeFilter,
  Field,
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

export function MasterCodes({ admin }: { admin: boolean }) {
  const master = useMaster<Code>("codes");
  const row = master.editing;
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
      filters={[
        { key: "group", label: "코드 종류", options: Object.entries(groups) },
        activeFilter,
      ]}
      form={
        <MasterForm
          key={row?.id ?? "new"}
          title={row ? `${row.code} 수정` : "코드 등록"}
          submit={submit}
          submitLabel="저장"
          close={() => master.open(undefined)}
          busy={master.busy}
        >
          <div className="master-fields">
            <label className="field">
              코드 종류
              <select
                name="group"
                defaultValue={
                  row?.group ?? master.params.get("group") ?? "item"
                }
              >
                {row && !(row.group in groups) && <option>{row.group}</option>}
                {Object.entries(groups).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <Field label="코드" name="code" value={row?.code} required />
            <Field
              label="명칭"
              name="label"
              value={row?.label}
              maxLength={200}
              required
            />
            <Field
              label="규격"
              name="specification"
              value={row?.specification}
              maxLength={4000}
            />
            <Field label="단위" name="unit" value={row?.unit} />
            <label className="field">
              활성 여부
              <select
                name="active"
                defaultValue={row?.active === false ? "false" : "true"}
              >
                <option value="true">활성</option>
                <option value="false">비활성</option>
              </select>
            </label>
          </div>
        </MasterForm>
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
                <th scope="row">{item.code}</th>
                <td>{item.label}</td>
                <td>{item.specification ?? "—"}</td>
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
                          onClick={() =>
                            void master.act(
                              item,
                              "deactivate",
                              "코드를 비활성화했습니다.",
                            )
                          }
                        >
                          비활성화
                        </button>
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
