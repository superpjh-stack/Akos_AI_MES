import { TrainingReview } from "./data/training";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Plus, RefreshCw, Download, Save, Sparkles } from "lucide-react";
import { useWorkspaceFilters } from "../workspace/api";
import { ProjectChoice, roles } from "./system/shared";
import { WorkspacePagination } from "../components/workspace";
import { useEstimatingQuery, type Page } from "./estimating/selection";
import { seoulTime } from "./estimating/format";
export { Profitability } from "./estimating/profitability";
import { QuoteConditions, QuoteItems } from "./estimating/editor";
import { Calculation } from "./estimating/breakdown";
import { can, downloadQuote, money, request, type Row } from "../api";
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
} from "../components/common";
export { Quotes } from "./estimating/quotes";
export function QuoteDetail({ user }: { user: Row }) {
  const { id } = useParams(),
    navigate = useNavigate();
  const { data, error, busy, reload } = useData(`/quotes/${id}`),
    codes = useData("/codes");
  const [draft, setDraft] = useState<Row | null>(null),
    [dirty, setDirty] = useState(false),
    [working, setWorking] = useState(false),
    [message, setMessage] = useState(""),
    [failure, setFailure] = useState(""),
    [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (data) {
      setDraft(structuredClone(data));
      setDirty(false);
    }
  }, [data]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  if (busy) return <Loading />;
  if (!draft) return <ErrorBox message={error} />;
  const d = draft;
  const edit = d.status === "draft" && can(user, "quotes");
  const change = (fn: (v: Row) => void) => {
    setDraft((prev) => {
      const next = structuredClone(prev!);
      fn(next);
      return next;
    });
    setDirty(true);
    setMessage("");
  };
  const action = async (fn: () => Promise<unknown>, success: string) => {
    setWorking(true);
    setFailure("");
    setMessage("");
    try {
      await fn();
      setMessage(success);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const save = () =>
    action(async () => {
      const saved = await request(`/quotes/${id}`, "PUT", d);
      setDraft(saved);
      setDirty(false);
    }, "저장했습니다.");
  const prediction = d.prediction;
  return (
    <>
      <Link className="back-link" to={`/projects/${d.project_id}`}>
        {d.project.project_code} 프로젝트
      </Link>
      <Head
        title={`견적 v${d.version} · ${d.project.name}`}
        sub={`${d.project.customer} · ${d.project.industry}`}
      >
        <Badge value={d.status} />
        {d.is_synthetic && <Badge value="가상 데이터" />}
        {edit && !dirty && (
          <Link
            className="secondary"
            to={`/estimating/automation?quote_id=${id}${d.is_synthetic ? "&include_synthetic=true" : ""}`}
          >
            단계별 견적 작성
          </Link>
        )}
        {!dirty && (
          <Link
            className="secondary"
            to={`/estimating/predictions?quote_id=${id}${d.is_synthetic ? "&include_synthetic=true" : ""}`}
          >
            예측 이력
          </Link>
        )}
        {dirty && <Badge value="저장 전 변경" />}
        {edit && (
          <button className="primary" disabled={working} onClick={save}>
            <Save size={16} />
            저장
          </button>
        )}
        {d.status === "confirmed" && (
          <button
            className="secondary"
            disabled={working}
            onClick={() =>
              action(() => downloadQuote(id!), "견적서를 내려받았습니다.")
            }
          >
            <Download size={16} />
            견적서 Excel
          </button>
        )}
      </Head>
      <ErrorBox message={failure} />
      {message && (
        <div className="notice success" role="status">
          {message}
        </div>
      )}
      <div className="quote-layout">
        <div>
          <QuoteConditions
            draft={d}
            change={change}
            edit={edit}
            working={working}
          />
          <QuoteItems
            draft={d}
            change={change}
            edit={edit}
            working={working}
            codes={codes.data}
          />
        </div>
        <aside className="quote-aside">
          <Panel title="저장된 견적 금액">
            <div className="quote-total">
              <span>견적 합계</span>
              <strong>{money(d.totals.total_amount)}</strong>
              <p>양식 산출 원가 {money(d.totals.formula_cost)}</p>
              {dirty && (
                <div className="notice">저장 후 금액을 다시 계산합니다.</div>
              )}
            </div>
          </Panel>
          <Panel title="AI 원가 · 납기">
            <div className="padded">
              {prediction ? (
                <>
                  <Badge
                    value={
                      prediction.model?.data_stage === "real"
                        ? "실데이터 모델"
                        : "가상 · 혼합 학습 모델"
                    }
                  />
                  <dl>
                    <dt>예상 원가</dt>
                    <dd>{money(prediction.cost.pred)}</dd>
                    <dt>예상 소요일</dt>
                    <dd>{Number(prediction.days.pred).toFixed(1)}일</dd>
                    <dt>리스크</dt>
                    <dd>
                      <Badge value={prediction.risk.overall} />
                    </dd>
                  </dl>
                  {d.prediction_stale && (
                    <div className="notice">
                      견적이 변경되었습니다. 예측을 다시 실행하세요.
                    </div>
                  )}
                  <small>
                    예측은 의사결정 참고값입니다. 모델 단계와 학습 자료를
                    확인하세요.
                  </small>
                </>
              ) : (
                <p className="muted">
                  저장된 내역으로 원가와 납기를 예측합니다. 예측 전에는 위험도를
                  판단하지 않습니다.
                </p>
              )}
              <button
                className="secondary full"
                disabled={working || dirty || !can(user, "quotes")}
                onClick={() =>
                  action(async () => {
                    const p = await request(`/quotes/${id}/predict`, "POST");
                    setDraft((v) => ({
                      ...v!,
                      prediction: p,
                      prediction_stale: false,
                    }));
                  }, "AI 예측을 완료했습니다.")
                }
              >
                <Sparkles size={16} />
                AI 예측 실행
              </button>
            </div>
          </Panel>
          {edit && can(user, "approve") && (
            <button
              className="primary full"
              disabled={working || dirty}
              onClick={() => setConfirm(true)}
            >
              견적 확정
            </button>
          )}
          {d.status === "confirmed" && can(user, "quotes") && (
            <button
              className="secondary full"
              disabled={working}
              onClick={() =>
                action(async () => {
                  const q = await request(`/quotes/${id}/revise`, "POST");
                  navigate(`/quotes/${q.id}`);
                  reload();
                }, "")
              }
            >
              새 개정본 작성
            </button>
          )}
        </aside>
      </div>
      <Calculation
        totals={{
          ...d.totals,
          items: d.items.map((item: Row) => ({
            name: item.name,
            quantity: item.quantity,
            ...item.calc,
          })),
        }}
        draft={d}
        settings={null}
      />
      {(d.revisions?.length > 0 || d.confirmed_at) && (
        <Panel title="개정 및 확정 이력">
          <Table
            rows={d.revisions || [d]}
            columns={[
              [
                "version",
                "개정",
                (r) => <Link to={`/quotes/${r.id}`}>v{r.version}</Link>,
              ],
              ["status", "상태", (r) => <Badge value={r.status} />],
              ["confirmed_at", "확정 시각", (r) => seoulTime(r.confirmed_at)],
              ["confirmed_by", "확정 담당자"],
            ]}
          />
        </Panel>
      )}
      {confirm && (
        <Modal title="견적 확정" onClose={() => setConfirm(false)}>
          <div className="padded">
            <p>
              {d.project.name} · 견적 v{d.version}
            </p>
            <h3>{money(d.totals.total_amount)}</h3>
            <p>
              확정한 견적은 수정할 수 없으며 이후 변경은 개정본으로 작성합니다.
            </p>
            <button
              className="primary"
              disabled={working}
              onClick={() =>
                action(async () => {
                  const q = await request(`/quotes/${id}/confirm`, "POST", {
                    confirmed_by: user.username,
                  });
                  setDraft(q);
                  setConfirm(false);
                }, "견적을 확정했습니다.")
              }
            >
              이 금액으로 확정
            </button>
            <ErrorBox message={failure} />
          </div>
        </Modal>
      )}
    </>
  );
}
export function Models() {
  const ds = useData("/models/dataset"),
    active = useData("/models/active"),
    versions = useData<Row[]>("/models");
  const [working, setWorking] = useState(false),
    [error, setError] = useState(""),
    [modal, setModal] = useState(false);
  return (
    <>
      <Head
        title="AI 학습 데이터 관리"
        sub="학습에 쓸 수 있는 자료를 확인하고, 부족한 실적을 보완하세요."
      />
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">AI TRAINING DATA</span>
          <h2>좋은 예측은, 검증된 실적에서 시작됩니다.</h2>
          <p>① 준비 상태 확인 → ② 프로젝트 자료 보완 → ③ 재학습 및 평가 확인</p>
        </div>
        <Sparkles size={46} aria-hidden="true" />
      </header>
      <div className="training-section-heading">
        <h2>전체 학습 데이터 현황</h2>
        <button
          className="secondary"
          onClick={() => {
            ds.reload();
            active.reload();
            versions.reload();
          }}
        >
          모델 현황 새로고침
        </button>
      </div>
      <p className="muted">
        전체 프로젝트 기준입니다. 아래 후보 검토의 프로젝트·기간 필터는 이
        현황과 재학습 범위에 적용되지 않습니다.
      </p>
      <ErrorBox message={error || ds.error || active.error || versions.error} />
      {ds.busy ? (
        <Loading />
      ) : (
        ds.data && (
          <div className="metrics">
            {[
              ["학습 가능 실제", ds.data.learnable_real],
              ["학습 가능 가상", ds.data.learnable_synthetic],
              ["학습 조건 미충족 실제", ds.data.real_excluded],
              [
                "학습 단계",
                ({ synthetic: "가상", mixed: "혼합", real: "실제" } as Row)[
                  ds.data.stage
                ],
              ],
            ].map(([label, value]) => (
              <div className="metric" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        )
      )}
      {active.data?.notice && (
        <div className="notice">{active.data.notice}</div>
      )}
      <TrainingReview />
      <Panel title="검토를 마쳤다면 모델 재학습">
        <div className="training-section-heading">
          <div>
            <h3>전체 학습 후보로 새 모델 만들기</h3>
            <p>
              화면에서 조회한 프로젝트만 학습하는 기능이 아닙니다. 학습을
              완료하면 새 버전이 운영 모델로 적용됩니다.
            </p>
            <p className="muted">
              {ds.data?.min_train_rows != null
                ? `최소 학습 자료 ${ds.data.min_train_rows}건이 필요합니다. `
                : ""}
              기본 설정은 실제 자료만 사용하며, 가상 자료 사용 여부는 실행 전
              선택합니다.
            </p>
          </div>
          <button
            className="primary"
            disabled={working || ds.busy || !!ds.error}
            onClick={() => setModal(true)}
          >
            <Sparkles size={16} />
            {working ? "학습 중…" : "모델 재학습"}
          </button>
        </div>
      </Panel>
      <Panel title="운영 모델 평가">
        <p className="muted">
          원가 MAPE는 원가 예측 오차율, 소요일수 MAE는 평균 오차 일수입니다. 두
          지표는 낮을수록 좋으며 평가 자료의 실제·가상 구분도 함께 확인하세요.
        </p>
        {active.busy ? (
          <Loading />
        ) : active.data ? (
          <Table
            rows={Object.values(active.data.judgement) as Row[]}
            columns={[
              ["label", "평가 지표"],
              [
                "value",
                "평가값",
                (r) =>
                  r.value == null ? "미확인" : Number(r.value).toFixed(2),
              ],
              ["goal", "목표"],
              ["verdict", "판정"],
            ]}
          />
        ) : (
          <div className="empty">운영 모델이 없습니다.</div>
        )}
      </Panel>
      <Panel title="학습 버전 이력">
        <p className="muted">
          운영 중인 버전과 이전 버전의 학습 자료 구성·평가 결과를 비교합니다.
        </p>
        <Table
          rows={versions.data || []}
          columns={[
            ["version", "버전"],
            ["trained_at", "학습 시각 (서울)", (r) => seoulTime(r.trained_at)],
            [
              "data_stage",
              "학습 단계",
              (r) =>
                (({ synthetic: "가상", mixed: "혼합", real: "실제" }) as Row)[
                  r.data_stage
                ] ?? "미확인",
            ],
            ["n_real", "실제 건수"],
            ["n_synthetic", "가상 건수"],
            [
              "eval_data",
              "평가 자료",
              (r) =>
                (
                  ({
                    mixed: "실제·가상 혼합 평가",
                    real: "실제 자료 평가",
                    synthetic: "가상 자료 평가",
                  }) as Record<string, string>
                )[r.eval_data] ?? "평가 자료 미확인",
            ],
            ["cost_mape", "원가 MAPE (%)", (r) => r.cost_mape ?? "미평가"],
            ["days_mae", "소요일수 MAE (일)", (r) => r.days_mae ?? "미평가"],
            [
              "is_active",
              "운영",
              (r) => (r.is_active ? <Badge value="active" /> : "이전 버전"),
            ],
          ]}
        />
      </Panel>
      {modal && (
        <Modal title="모델 재학습" onClose={() => setModal(false)}>
          <RecordForm
            submit="학습 시작"
            onDone={() => {
              setModal(false);
              ds.reload();
              active.reload();
              versions.reload();
            }}
            onSave={async (d) => {
              setWorking(true);
              setError("");
              try {
                await request("/models/train", "POST", {
                  include_synthetic: d.include === "포함",
                });
              } finally {
                setWorking(false);
              }
            }}
          >
            <div className="form-wide notice">
              검토 화면의 조회 조건과 별개로 전체 학습 가능 프로젝트에서 새
              버전을 학습하고 운영 모델로 적용합니다. 가상 데이터 평가는 사업
              목표 달성 지표로 사용하지 않습니다.
            </div>
            <Field
              name="include"
              label="가상 학습 자료"
              options={["미포함", "포함"]}
              value="미포함"
            />
          </RecordForm>
        </Modal>
      )}
    </>
  );
}
export function Accounts({ title = "계정 · 권한" }: { title?: string }) {
  const { params, update } = useEstimatingQuery();
  const {
    value: { page_size: pageSize, page },
  } = useWorkspaceFilters();
  const query = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize),
  });
  for (const key of ["role", "active"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const users = useData<Page>(`/users?${query}`);
  const [selected, setSelected] = useState<Row | null>(null);
  const [synthetic, setSynthetic] = useState(false);
  return (
    <>
      <Head
        title={title}
        sub="담당 역할과 프로젝트 배정으로 접근 범위를 관리합니다."
      >
        <button className="primary" onClick={() => setSelected({})}>
          <Plus size={16} />
          계정 등록
        </button>
      </Head>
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
      <ErrorBox message={users.error} />
      {users.busy ? (
        <Loading />
      ) : (
        <Panel title="계정 목록">
          <Table
            paginate={false}
            rows={users.data?.items ?? []}
            columns={[
              ["username", "아이디"],
              ["display_name", "이름"],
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
                  r.role === "admin" ? "전체" : `${r.project_ids.length}개`,
              ],
              [
                "edit",
                "관리",
                (r) => (
                  <button className="subtle" onClick={() => setSelected(r)}>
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
                <Field name="username" label="아이디 (영문 소문자·숫자)" />
                <Field name="display_name" label="표시 이름" />
                <Field
                  name="password"
                  label="비밀번호 (12자 이상)"
                  type="password"
                />
              </>
            )}
            <Field
              name="role"
              label="역할"
              options={Object.entries(roles).map(([value, label]) => ({
                value,
                label,
              }))}
              value={selected.role || "viewer"}
            />
            {selected.id && (
              <Field
                name="active"
                label="계정 상태"
                options={["활성", "비활성"]}
                value={selected.active ? "활성" : "비활성"}
              />
            )}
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
              <label className="check">
                <input
                  type="checkbox"
                  checked={synthetic}
                  onChange={(e) => setSynthetic(e.target.checked)}
                />{" "}
                가상 프로젝트 포함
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
              권한 변경 시 해당 계정의 기존 로그인 세션이 종료됩니다.
            </div>
          </RecordForm>
        </Modal>
      )}
    </>
  );
}
export function Audit() {
  const { data, error, busy, reload } = useData<Row[]>("/security-audit");
  return (
    <>
      <Head
        title="보안 이력"
        sub="로그인 및 계정 권한 변경의 최근 200건을 확인합니다."
      >
        <button className="secondary" onClick={reload}>
          <RefreshCw size={16} />
          새로고침
        </button>
      </Head>
      <ErrorBox message={error} />
      {busy ? (
        <Loading />
      ) : (
        <Panel title="감사 로그">
          <Table
            rows={data || []}
            columns={[
              ["at", "기록 시각"],
              ["actor", "계정"],
              ["action", "작업"],
              ["target", "대상"],
            ]}
          />
        </Panel>
      )}
    </>
  );
}
