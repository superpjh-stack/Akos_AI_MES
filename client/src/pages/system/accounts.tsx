import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import {
  Head,
  Panel,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Field,
  Modal,
  RecordForm,
  useData,
} from "../../components/common";
import { WorkspacePagination } from "../../components/workspace";
import { useWorkspaceFilters } from "../../workspace/api";
import { useEstimatingQuery, type Page } from "../estimating/selection";
import { request, type Row } from "../../api";
import { ProjectChoice, roles } from "./shared";
const roleHelp: Record<string, string> = {
  admin:
    "모든 프로젝트와 사용자·시스템 관리에 접근합니다. 관리자 권한이 필요한 담당자에게만 부여하세요.",
  manager:
    "배정된 프로젝트의 업무를 관리합니다. 담당 프로젝트를 함께 선택하세요.",
  estimator: "배정된 프로젝트의 견적 업무를 담당합니다.",
  buyer: "배정된 프로젝트의 구매·조달 업무를 담당합니다.",
  quality: "배정된 프로젝트의 품질·검사 업무를 담당합니다.",
  viewer: "배정된 프로젝트를 조회합니다. 업무 데이터 수정 권한은 없습니다.",
};
export function Accounts({ title = "계정 · 권한" }: { title?: string }) {
  const { params, update } = useEstimatingQuery();
  const {
    value: { page_size: pageSize, page },
  } = useWorkspaceFilters();
  const query = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize),
  });
  for (const key of ["role", "active", "q", "unassigned"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const users = useData<
    Page & {
      summary?: {
        total: number;
        active: number;
        inactive: number;
        unassigned: number;
      };
    }
  >(`/users?${query}`);
  const [selected, setSelected] = useState<Row | null>(null);
  const [synthetic, setSynthetic] = useState(false);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [message, setMessage] = useState("");
  const summary = users.data?.summary;
  const appliedSearch = params.get("q") ?? "";
  useEffect(() => setSearch(appliedSearch), [appliedSearch]);
  function openAccount(row: Row) {
    setSelected(row);
    setSynthetic(false);
    setMessage("");
  }
  return (
    <>
      <Head
        title={title}
        sub="담당 역할과 프로젝트 배정으로 접근 범위를 관리합니다."
      >
        <button
          className="primary"
          onClick={() =>
            openAccount({ role: "viewer", active: true, project_ids: [] })
          }
        >
          <Plus size={16} />
          계정 등록
        </button>
      </Head>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <div className="account-summary" aria-label="전체 계정 현황">
        {[
          ["전체 계정", summary?.total, ""],
          ["활성 계정", summary?.active, "true"],
          ["비활성 계정", summary?.inactive, "false"],
          ["프로젝트 미배정", summary?.unassigned, "unassigned"],
        ].map(([label, count, filter]) => (
          <button
            key={String(label)}
            className="account-stat"
            onClick={() =>
              update({
                active: filter === "unassigned" ? "" : String(filter),
                unassigned: filter === "unassigned" ? "true" : "",
                role: "",
                q: "",
                page: 1,
              })
            }
          >
            <span>{label}</span>
            <strong>{count ?? "—"}</strong>
            <small>
              {filter === "unassigned"
                ? "활성 계정 중 관리자 제외"
                : "전체 사용자 기준"}
            </small>
          </button>
        ))}
      </div>
      <form
        className="workspace-filters"
        onSubmit={(e) => {
          e.preventDefault();
          update({ q: search.trim(), page: 1 });
        }}
      >
        <label className="field">
          사용자 검색
          <input
            type="search"
            value={search}
            maxLength={100}
            placeholder="이름 또는 아이디로 찾기"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button type="submit" className="primary">
          검색
        </button>
      </form>
      <div className="workspace-filters">
        <label className="field">
          역할
          <select
            value={params.get("role") ?? ""}
            onChange={(e) => update({ role: e.target.value, page: 1 })}
          >
            <option value="">전체 역할</option>
            {Object.entries(roles).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          계정 상태
          <select
            value={params.get("active") ?? ""}
            onChange={(e) => update({ active: e.target.value, page: 1 })}
          >
            <option value="">전체 상태</option>
            <option value="true">활성</option>
            <option value="false">비활성</option>
          </select>
        </label>
      </div>
      <div className="account-toolbar">
        <span>
          {params.get("unassigned") === "true" ? "프로젝트 미배정 계정 · " : ""}
          검색 결과 {users.data?.total ?? "—"}명
        </span>
        <button
          className="subtle"
          onClick={() => {
            setSearch("");
            update({ q: "", role: "", active: "", unassigned: "", page: 1 });
          }}
        >
          필터 초기화
        </button>
        <Link to="/system/logs?kind=security&action=account">
          계정 변경 이력
        </Link>
      </div>
      <ErrorBox message={users.error} />
      {users.busy ? (
        <Loading />
      ) : (
        <Panel title="계정 목록">
          <Table
            paginate={false}
            rows={users.data?.items ?? []}
            empty="조건에 맞는 계정이 없습니다. 검색어나 필터를 바꾸거나 새 계정을 등록하세요."
            columns={[
              [
                "username",
                "사용자",
                (r) => (
                  <div className="account-identity">
                    <strong>{r.display_name}</strong>
                    <span>@{r.username}</span>
                  </div>
                ),
              ],
              ["role_label", "역할"],
              [
                "active",
                "상태",
                (r) => <Badge value={r.active ? "active" : "비활성"} />,
              ],
              [
                "project_ids",
                "배정 프로젝트",
                (r) =>
                  r.role === "admin" ? (
                    <span className="account-access">전체 프로젝트</span>
                  ) : r.project_ids.length ? (
                    <span
                      title={Object.values(r.project_labels ?? {}).join(" / ")}
                    >
                      {r.project_ids.length}개 배정
                      <small className="account-projects">
                        {Object.values(r.project_labels ?? {})
                          .slice(0, 2)
                          .join(" · ")}
                      </small>
                    </span>
                  ) : (
                    <span className="account-unassigned">
                      미배정 · 프로젝트 접근 불가
                    </span>
                  ),
              ],
              [
                "edit",
                "관리",
                (r) => (
                  <button className="subtle" onClick={() => openAccount(r)}>
                    권한 변경
                  </button>
                ),
              ],
            ]}
          />
          {users.data && (
            <WorkspacePagination
              total={users.data.total}
              page={page}
              page_size={pageSize}
              onChange={(next) => update({ page: next })}
            />
          )}
        </Panel>
      )}
      {selected && (
        <Modal
          title={selected.id ? "권한 변경" : "계정 등록"}
          onClose={() => setSelected(null)}
        >
          <RecordForm
            onDone={() => {
              setSelected(null);
              setMessage(
                selected.id
                  ? "계정 권한과 프로젝트 배정을 저장했습니다. 해당 사용자는 다시 로그인해야 합니다."
                  : "새 계정을 등록했습니다.",
              );
              users.reload();
            }}
            onSave={(d) => {
              const ids = selected.project_ids || [];
              return selected.id
                ? request(`/users/${selected.id}`, "PUT", {
                    role: d.role,
                    active: d.active === "활성",
                    project_ids: ids,
                  })
                : request("/users", "POST", {
                    username: d.username,
                    display_name: d.display_name,
                    password: d.password,
                    role: d.role,
                    project_ids: ids,
                  });
            }}
          >
            {!selected.id && (
              <>
                <label className="field">
                  아이디
                  <input
                    name="username"
                    required
                    minLength={3}
                    maxLength={64}
                    pattern="[a-z0-9][a-z0-9_.-]+"
                    autoComplete="off"
                    placeholder="영문 소문자·숫자, 3자 이상"
                  />
                  <small>
                    밑줄(_), 마침표(.), 하이픈(-)도 사용할 수 있습니다.
                  </small>
                </label>
                <Field name="display_name" label="표시 이름" />
                <label className="field">
                  비밀번호 (12자 이상)
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={128}
                  />
                </label>
              </>
            )}
            {selected.id && (
              <div className="form-wide account-editor-heading">
                <strong>{selected.display_name}</strong>
                <span>@{selected.username}</span>
                <Link to={`/system/logs?kind=security&action=account`}>
                  변경 이력 보기
                </Link>
              </div>
            )}
            <label className="field">
              역할
              <select
                name="role"
                value={selected.role || "viewer"}
                onChange={(e) =>
                  setSelected({ ...selected, role: e.target.value })
                }
              >
                {Object.entries(roles).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {selected.id && (
              <label className="field">
                계정 상태
                <select
                  name="active"
                  value={selected.active ? "활성" : "비활성"}
                  onChange={(e) =>
                    setSelected({
                      ...selected,
                      active: e.target.value === "활성",
                    })
                  }
                >
                  <option>활성</option>
                  <option>비활성</option>
                </select>
              </label>
            )}
            <p className="notice form-wide">
              {roleHelp[selected.role || "viewer"]}
            </p>
            <fieldset className="form-wide project-picker">
              <legend>배정 프로젝트</legend>
              <p className="muted">
                관리자는 모든 프로젝트에 접근할 수 있습니다.
              </p>
              <ul>
                {(selected.project_ids || []).map((id: number) => (
                  <li key={id}>
                    {selected.project_labels?.[id] ?? `프로젝트 #${id}`}{" "}
                    <button
                      type="button"
                      className="subtle"
                      aria-label={`프로젝트 #${id} 배정 해제`}
                      onClick={() =>
                        setSelected({
                          ...selected,
                          project_ids: selected.project_ids.filter(
                            (value: number) => value !== id,
                          ),
                        })
                      }
                    >
                      배정 해제
                    </button>
                  </li>
                ))}
              </ul>
              <label className="field">
                프로젝트 검색 범위
                <select
                  value={synthetic ? "all" : "real"}
                  onChange={(e) => setSynthetic(e.target.value === "all")}
                >
                  <option value="real">실제 프로젝트</option>
                  <option value="all">전체 · 테스트 프로젝트 포함</option>
                </select>
              </label>
              <ProjectChoice
                label="배정할 프로젝트 추가"
                value={null}
                synthetic={synthetic}
                onChange={(id, label) => {
                  const assigned: number[] = selected.project_ids || [];
                  if (id != null && !assigned.includes(id))
                    setSelected({
                      ...selected,
                      project_ids: [...assigned, id],
                      project_labels: {
                        ...selected.project_labels,
                        [id]: label,
                      },
                    });
                }}
              />
            </fieldset>
            <div className="notice form-wide">
              <strong>저장 후 적용 내용</strong>
              <p>
                {roles[(selected.role || "viewer") as keyof typeof roles]} ·{" "}
                {selected.active === false ? "로그인 차단" : "로그인 가능"} ·{" "}
                {selected.role === "admin"
                  ? "전체 프로젝트 접근"
                  : `${selected.project_ids?.length || 0}개 프로젝트 접근`}
              </p>
              {selected.role !== "admin" && !selected.project_ids?.length && (
                <p>
                  프로젝트를 배정하지 않으면 프로젝트 업무 데이터를 조회할 수
                  없습니다.
                </p>
              )}
              {selected.id && (
                <p>
                  권한 변경 시 해당 계정의 기존 로그인 세션이 종료됩니다. 현재
                  관리자 자신의 권한과 활성 상태는 해제할 수 없습니다.
                </p>
              )}
            </div>
          </RecordForm>
        </Modal>
      )}
    </>
  );
}
