import { sampleMenuHref } from "../workspace/sample-scope";
import { RelatedWork } from "../components/related-work";
import { DocumentLibrary } from "./documents";
import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowUpRight,
  Plus,
  RefreshCw,
  FolderKanban,
  Package,
  ShieldAlert,
  CalendarClock,
  CheckCheck,
} from "lucide-react";
import { can, day, money, request, type Row } from "../api";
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
  SearchBox,
  useData,
} from "../components/common";
const projectLink = (r: Row) => (
  <Link className="record-link" to={`/projects/${r.project_id ?? r.id}`}>
    {r.project_code}
    <ArrowUpRight size={14} />
  </Link>
);
const purchaseColumns: [string, string, ((r: Row) => React.ReactNode)?][] = [
  ["project_code", "프로젝트", projectLink],
  ["reference", "발주번호"],
  ["material", "자재"],
  ["supplier", "공급사"],
  ["quantity", "발주량"],
  ["received", "입고량"],
  ["remaining", "잔량"],
  ["needed_on", "필요일"],
  ["risk", "납기 상태", (r) => <Badge value={r.risk} />],
];
const fatColumns: [string, string, ((r: Row) => React.ReactNode)?][] = [
  ["project_code", "프로젝트", projectLink],
  ["item_code", "시험항목"],
  ["standard", "시험 기준"],
  ["tested_on", "시험일"],
  ["result", "결과", (r) => <Badge value={r.result} />],
  ["issue", "실패 내용"],
  ["action", "조치 내용"],
  ["recorded_by", "기록자"],
];
export function Overview() {
  const [params] = useSearchParams();
  const synthetic = params.get("include_synthetic") === "true";
  const suffix = synthetic ? "?include_synthetic=true" : "";
  const { data: d, error, busy, reload } = useData(`/platform/overview${suffix}`);
  const ps = useData<Row[]>(`/platform/projects${suffix}`);
  return (
    <>
      <Head
        title="운영 현황"
        sub="프로젝트의 흐름과 지금 확인할 업무를 한눈에 파악하세요."
      >
        <button
          className="secondary"
          onClick={() => {
            reload();
            ps.reload();
          }}
        >
          <RefreshCw size={16} />
          새로고침
        </button>
        <Link className="primary" to={sampleMenuHref("/projects", params.toString())}>
          <Plus size={17} />
          프로젝트 관리
        </Link>
      </Head>
      <ErrorBox message={error} />
      {busy ? (
        <Loading />
      ) : (
        d && (
          <>
            <div className="overview-intro">
              <div>
                <span className="eyebrow">OPERATION OVERVIEW</span>
                <h2>
                  연결된 데이터로,
                  <br />더 명확한 제조 의사결정.
                </h2>
                <p>견적부터 구매, 품질까지 프로젝트별로 이어서 확인하세요.</p>
              </div>
              <div className="overview-date">
                <span>업무 기준일</span>
                <strong>{d.as_of.replaceAll("-", " . ")}</strong>
                <small>{synthetic ? "샘플 포함 · 전체 프로젝트 기준" : "실제 데이터 기준"}</small>
              </div>
            </div>
            <div className="metrics">
              {[
                [
                  FolderKanban,
                  "프로젝트",
                  d.project_count,
                  synthetic ? "샘플 포함 전체 프로젝트" : "등록된 실제 프로젝트",
                  "/projects",
                ],
                [
                  Package,
                  "구매 발주",
                  d.purchase_count,
                  "프로젝트별 발주 내역",
                  "/purchases",
                ],
                [
                  CalendarClock,
                  "납기 확인 필요",
                  d.delayed_purchases.length,
                  "필요일·약속일 기준 지연",
                  "/purchases",
                ],
                [
                  ShieldAlert,
                  "미해결 FAT",
                  d.open_fails,
                  "최신 시험 결과 FAIL",
                  "/fat",
                ],
              ].map(([Icon, label, value, sub, to]) => {
                const I = Icon as typeof Package;
                return (
                  <Link
                    className="metric"
                    key={String(label)}
                    to={sampleMenuHref(to as string, params.toString())}
                  >
                    <div>
                      <span>{label as string}</span>
                      <I size={19} />
                    </div>
                    <strong>
                      {value as number}
                      <small>건</small>
                    </strong>
                    <p>{sub as string}</p>
                  </Link>
                );
              })}
            </div>
            <div className="split">
              <Panel
                title="우선 확인할 업무"
                action={<span className="muted">규칙 기반 현황</span>}
              >
                {d.delayed_purchases.length || d.open_fails ? (
                  <div className="attention-list">
                    {d.delayed_purchases.slice(0, 4).map((r: Row) => (
                      <Link key={`p${r.id}`} to={`/projects/${r.project_id}`}>
                        <span className="attention-icon">
                          <CalendarClock size={19} />
                        </span>
                        <div>
                          <strong>{r.material}</strong>
                          <small>
                            {r.project_code} · 필요일 {r.needed_on}
                          </small>
                        </div>
                        <Badge value={r.risk} />
                      </Link>
                    ))}
                    {d.fat_issues.slice(0, 3).map((r: Row) => (
                      <Link key={`f${r.id}`} to={`/projects/${r.project_id}`}>
                        <span className="attention-icon">
                          <ShieldAlert size={19} />
                        </span>
                        <div>
                          <strong>{r.item_code}</strong>
                          <small>
                            {r.project_code} · {r.issue}
                          </small>
                        </div>
                        <Badge value={r.result} />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <div className="empty">
                    <CheckCheck size={30} />
                    <strong>등록된 기록에 지연·미해결 FAT가 없습니다.</strong>
                    <span>
                      발주와 시험 기록이 쌓이면 이곳에서 확인할 수 있습니다.
                    </span>
                  </div>
                )}
                {d.unknown_delivery_count > 0 && (
                  <div className="notice">
                    납기 미확인 발주 {d.unknown_delivery_count}건 · 구매
                    화면에서 확인하세요.
                  </div>
                )}
              </Panel>
              <Panel title="사업 목표 추적">
                <div className="target-list">
                  {d.kpis.map((k: Row) => (
                    <div key={k.name}>
                      <div>
                        <strong>{k.name}</strong>
                        <Badge value="실적 미수집" />
                      </div>
                      <p>
                        <span>
                          기준 <b>{k.baseline}</b>
                        </span>
                        <ArrowUpRight size={17} />
                        <span>
                          목표 <b>{k.target}</b> {k.unit}
                        </span>
                      </p>
                    </div>
                  ))}
                  <p className="muted">
                    실측 데이터가 연결되면 달성률을 계산합니다.
                  </p>
                </div>
              </Panel>
            </div>
            <Panel
              title="프로젝트 현황"
              action={<Link to={sampleMenuHref("/projects", params.toString())}>전체 보기</Link>}
            >
              <ErrorBox message={ps.error} />
              <Table
                rows={(ps.data || []).slice(0, 6)}
                columns={projectColumns}
              />
            </Panel>
            <div className="integration-strip">
              <span>데이터 연결</span>
              <Badge value="프로젝트 · 구매 · FAT 운영" />
              <span>MES / PDM 미연계</span>
              <span>문서 RAG 준비 전</span>
            </div>
          </>
        )
      )}
    </>
  );
}
const projectColumns: [string, string, ((r: Row) => React.ReactNode)?][] = [
  ["project_code", "프로젝트 코드", projectLink],
  ["name", "프로젝트명"],
  ["customer", "고객사"],
  ["industry", "산업군"],
  ["status", "진행 상태", (r) => <Badge value={r.status} />],
  [
    "is_synthetic",
    "데이터",
    (r) => (r.is_synthetic ? <Badge value="가상" /> : "실제"),
  ],
];
export function Projects({ user }: { user: Row }) {
  const [params, setParams] = useSearchParams();
  const synthetic = params.get("include_synthetic") === "true";
  const setSynthetic = (value: boolean) => { const next = new URLSearchParams(params); next.set("include_synthetic", String(value)); setParams(next); };
  const [q, setQ] = useState(""),
    [modal, setModal] = useState(
      can(user, "projects") && params.get("create") === "true",
    );
  const { data, error, busy, reload } = useData<Row[]>(
    `/platform/projects?include_synthetic=${synthetic}`,
  );
  const codes = useData("/codes");
  const navigate = useNavigate();
  return (
    <>
      <Head
        title="프로젝트"
        sub="견적, 발주, FAT 이력을 프로젝트 단위로 연결합니다."
      >
        {can(user, "projects") && (
          <button className="primary" onClick={() => setModal(true)}>
            <Plus size={17} />
            프로젝트 등록
          </button>
        )}
      </Head>
      <div className="filter-bar">
        <SearchBox value={q} onChange={setQ} />
        <label className="check">
          <input
            type="checkbox"
            checked={synthetic}
            onChange={(e) => setSynthetic(e.target.checked)}
          />
          가상 데이터 포함
        </label>
        <button className="secondary" onClick={reload}>
          <RefreshCw size={16} />
          새로고침
        </button>
      </div>
      <ErrorBox message={error} />
      {busy ? (
        <Loading />
      ) : (
        <Panel title="프로젝트 목록">
          <Table
            rows={(data || []).filter((r) =>
              `${r.project_code} ${r.name} ${r.customer}`
                .toLowerCase()
                .includes(q.toLowerCase()),
            )}
            columns={projectColumns}
          />
        </Panel>
      )}
      {modal && (
        <Modal title="새 프로젝트" onClose={() => setModal(false)}>
          <RecordForm
            onSave={async (d) => {
              const p = await request("/platform/projects", "POST", {
                ...d,
                project_code: d.project_code || null,
                recorded_by: user.username,
              });
              navigate(`/projects/${p.id}`);
            }}
            onDone={() => setModal(false)}
          >
            <Field
              name="project_code"
              label="프로젝트 코드 (비우면 자동 발급)"
              required={false}
            />
            <Field name="name" label="프로젝트명" />
            <Field name="customer" label="고객사" />
            <Field
              name="industry"
              label="산업군"
              options={codes.data?.industry || []}
            />
          </RecordForm>
        </Modal>
      )}
    </>
  );
}
export function ProjectDetail({ user }: { user: Row }) {
  const { id } = useParams(),
    navigate = useNavigate();
  const { data: d, error, busy, reload } = useData(`/platform/projects/${id}`);
  const [tabParams, setTabParams] = useSearchParams();
  const tab = tabParams.get("tab") || "purchases";
  const setTab = (key: string) => setTabParams({ tab: key });
  const [modal, setModal] = useState(""),
    [selected, setSelected] = useState<Row | null>(null),
    [actionError, setActionError] = useState("");
  const close = () => {
    setModal("");
    setSelected(null);
  };
  const done = () => {
    close();
    reload();
  };
  if (busy) return <Loading />;
  if (!d) return <ErrorBox message={error} />;
  const p = d.project;
  const createQuote = async () => {
    try {
      const q = await request("/quotes", "POST", {
        project_id: p.id,
        items: [],
      });
      navigate(`/quotes/${q.id}`);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };
  return (
    <>
      <Link className="back-link" to="/projects">
        프로젝트 목록
      </Link>
      <Head
        title={p.name}
        sub={`${p.project_code} · ${p.customer} · ${p.industry}`}
      >
        <Badge value={p.status} />
        {p.is_synthetic && <Badge value="가상 데이터" />}
        <button className="secondary" onClick={reload}>
          <RefreshCw size={16} />
          새로고침
        </button>
      </Head>
      <ErrorBox message={actionError} />
      <div className="project-summary">
        <div>
          <span>견적 버전</span>
          <strong>{d.quotes.length}</strong>
        </div>
        <div>
          <span>구매 발주</span>
          <strong>{d.purchases.length}</strong>
        </div>
        <div>
          <span>미해결 FAT</span>
          <strong>
            {
              d.fat.filter((r: Row) => r.is_latest && r.result === "FAIL")
                .length
            }
          </strong>
        </div>
        <div>
          <span>변경 이력</span>
          <strong>{d.audit.length}</strong>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {[
          ["documents", "자료실"],
          ["purchases", "구매 · 입고"],
          ["fat", "FAT · 품질"],
          ["quotes", "견적"],
          ["audit", "변경 이력"],
        ].map(([key, title]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "selected" : ""}
            onClick={() => setTab(key)}
          >
            {title}
          </button>
        ))}
      </div>
      {tab === "documents" && (
        <DocumentLibrary
          projectId={id!}
          user={user}
          key={
            id +
            "-" +
            (tabParams.get("version_id") ?? "library") +
            "-" +
            tabParams.get("offset")
          }
          approvedOnly={tabParams.get("approved_only") === "true"}
          initialOffset={Math.max(0, Number(tabParams.get("offset")) || 0)}
          initialVersion={Number(tabParams.get("version_id")) || null}
        />
      )}
      {tab === "purchases" && (
        <Panel
          title="발주 및 입고 내역"
          action={
            can(user, "purchase") && (
              <button className="primary" onClick={() => setModal("purchase")}>
                <Plus size={16} />
                발주 등록
              </button>
            )
          }
        >
          <Table
            rows={d.purchases}
            columns={[
              ...purchaseColumns.slice(1),
              [
                "action",
                "처리",
                (r) => (
                  <div className="actions">
                    <button
                      className="subtle"
                      onClick={() => {
                        setSelected(r);
                        setModal("history");
                      }}
                    >
                      입고 이력
                    </button>
                    {can(user, "purchase") && Number(r.remaining) > 0 && (
                      <button
                        className="subtle"
                        onClick={() => {
                          setSelected(r);
                          setModal("receipt");
                        }}
                      >
                        입고 등록
                      </button>
                    )}
                  </div>
                ),
              ],
            ]}
          />
        </Panel>
      )}
      {tab === "fat" && (
        <Panel
          title="시험 결과 및 재시험 이력"
          action={
            can(user, "fat") && (
              <button className="primary" onClick={() => setModal("fat")}>
                <Plus size={16} />
                시험 기록
              </button>
            )
          }
        >
          <Table
            rows={d.fat}
            columns={[
              ...fatColumns.slice(1),
              [
                "is_latest",
                "이력",
                (r) => (r.is_latest ? "최신" : "이전 결과"),
              ],
              [
                "action_button",
                "재시험",
                (r) =>
                  can(user, "fat") && r.is_latest && r.result === "FAIL" ? (
                    <button
                      className="subtle"
                      onClick={() => {
                        setSelected(r);
                        setModal("fat");
                      }}
                    >
                      재시험 기록
                    </button>
                  ) : (
                    "—"
                  ),
              ],
            ]}
          />
        </Panel>
      )}
      {tab === "quotes" && (
        <Panel
          title="연결된 견적"
          action={
            can(user, "quotes") && (
              <button className="primary" onClick={createQuote}>
                <Plus size={16} />
                견적 작성
              </button>
            )
          }
        >
          <Table
            rows={d.quotes}
            columns={[
              [
                "version",
                "버전",
                (r) =>
                  can(user, "quotes") ? (
                    <Link to={`/quotes/${r.id}`}>견적 v{r.version}</Link>
                  ) : (
                    `v${r.version}`
                  ),
              ],
              ["status", "상태", (r) => <Badge value={r.status} />],
              ...(can(user, "quotes")
                ? [
                    ["amount", "견적 금액", (r: Row) => money(r.amount)] as [
                      string,
                      string,
                      (row: Row) => React.ReactNode,
                    ],
                  ]
                : []),
            ]}
          />
        </Panel>
      )}
      {tab === "audit" && (
        <Panel title="변경 이력">
          <Table
            rows={d.audit}
            columns={[
              ["at", "기록 시각"],
              ["actor", "기록자"],
              ["action", "변경 작업"],
              ["entity_id", "대상 ID"],
            ]}
          />
        </Panel>
      )}
      <RelatedWork role={user.role} scope={{ project_id: p.id, include_synthetic: !!p.is_synthetic }} />
      {modal && (
        <Modal
          title={
            (
              {
                purchase: "발주 등록",
                receipt: "입고 등록",
                fat: selected ? "재시험 기록" : "FAT 시험 기록",
                history: "입고 이력",
              } as Row
            )[modal]
          }
          onClose={close}
        >
          {modal === "history" ? (
            <Table
              rows={selected?.receipts || []}
              columns={[
                ["reference", "입고번호"],
                ["quantity", "수량"],
                ["lot", "LOT"],
                ["received_on", "입고일"],
                ["recorded_by", "기록자"],
              ]}
            />
          ) : (
            <RecordForm
              onDone={done}
              onSave={async (f) => {
                const common = { ...f, recorded_by: user.username };
                if (modal === "purchase")
                  return request(`/platform/projects/${id}/purchases`, "POST", {
                    ...common,
                    promised_on: f.promised_on || null,
                  });
                if (modal === "receipt")
                  return request(
                    `/platform/purchases/${selected?.id}/receipts`,
                    "POST",
                    common,
                  );
                return request(`/platform/projects/${id}/fat`, "POST", {
                  ...common,
                  item_code: selected?.item_code || f.item_code,
                  standard: selected?.standard || f.standard,
                  previous_id: selected?.id || null,
                });
              }}
            >
              {modal === "purchase" ? (
                <>
                  <Field name="reference" label="발주번호" />
                  <Field name="material" label="자재명" />
                  <Field name="supplier" label="공급사" />
                  <Field name="quantity" label="발주 수량" type="number" />
                  <Field name="unit" label="단위" value="EA" />
                  <Field
                    name="ordered_on"
                    label="발주일"
                    type="date"
                    value={day()}
                  />
                  <Field name="needed_on" label="필요일" type="date" />
                  <Field
                    name="promised_on"
                    label="약속일"
                    type="date"
                    required={false}
                  />
                </>
              ) : modal === "receipt" ? (
                <>
                  <div className="form-wide notice">
                    {selected?.material} · 잔량 {selected?.remaining}{" "}
                    {selected?.unit}
                  </div>
                  <Field name="reference" label="입고번호" />
                  <Field name="quantity" label="입고 수량" type="number" />
                  <Field
                    name="received_on"
                    label="입고일"
                    type="date"
                    value={day()}
                  />
                  <Field name="lot" label="LOT" />
                </>
              ) : (
                <>
                  {selected ? (
                    <div className="form-wide notice">
                      {selected.item_code} · 기준: {selected.standard} · 이전
                      결과 #{selected.id}
                    </div>
                  ) : (
                    <>
                      <Field name="item_code" label="시험항목 코드" />
                      <Field name="standard" label="시험 기준" />
                    </>
                  )}
                  <Field
                    name="tested_on"
                    label="시험일"
                    type="date"
                    value={day()}
                  />
                  <Field
                    name="result"
                    label="결과"
                    options={["PASS", "FAIL"]}
                  />
                  <Field
                    name="issue"
                    label="실패 내용 (FAIL 필수)"
                    type="textarea"
                    required={false}
                  />
                  <Field
                    name="action"
                    label="조치 내용"
                    type="textarea"
                    required={!!selected}
                  />
                </>
              )}
            </RecordForm>
          )}
        </Modal>
      )}
    </>
  );
}
export function OperationsList({ kind }: { kind: "purchases" | "fat" }) {
  const [params, setParams] = useSearchParams();
  const purchase = kind === "purchases";
  const dateKey = purchase ? "needed_on" : "tested_on",
    statusKey = purchase ? "status" : "result";
  const allowed = ["project_code", dateKey, statusKey, "include_synthetic"];
  const query = new URLSearchParams();
  allowed.forEach((k) => {
    if (params.get(k)) query.set(k, params.get(k)!);
  });
  const { data, error, busy, reload } = useData<Row[]>(
    `/platform/${purchase ? "purchases" : "fat-results"}?${query}`,
  );
  return (
    <>
      <Head
        title={purchase ? "구매 · 입고" : "FAT · 품질"}
        sub={
          purchase
            ? "발주 잔량과 납기 상태를 확인하고 프로젝트에서 입고를 기록하세요."
            : "최신 시험 결과를 확인하고 프로젝트에서 조치 및 재시험을 기록하세요."
        }
      >
        <button className="secondary" onClick={reload}>
          <RefreshCw size={16} />
          새로고침
        </button>
      </Head>
      <form
        className="filter-bar"
        key={`${kind}${params}`}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setParams(
            Object.fromEntries([...f].filter(([, v]) => !!v)) as Record<
              string,
              string
            >,
          );
        }}
      >
        <Field
          name="project_code"
          label="프로젝트 코드"
          value={params.get("project_code") || ""}
          required={false}
        />
        <Field
          name={dateKey}
          label={purchase ? "필요일" : "시험일"}
          type="date"
          value={params.get(dateKey) || ""}
          required={false}
        />
        <Field
          name={statusKey}
          label="상태"
          options={
            purchase
              ? [
                  "납기 초과",
                  "지연 예상",
                  "납기 미확인",
                  "일정 내",
                  "입고 완료",
                  "지연 입고",
                ]
              : ["PASS", "FAIL"]
          }
          value={params.get(statusKey) || ""}
          required={false}
        />
        <button className="primary">조회</button>
        <button
          type="button"
          className="secondary"
          onClick={() => setParams({})}
        >
          초기화
        </button>
        <label className="check">
          <input
            name="include_synthetic"
            value="true"
            type="checkbox"
            defaultChecked={params.get("include_synthetic") === "true"}
          />
          가상 포함
        </label>
      </form>
      <ErrorBox message={error} />
      {busy ? (
        <Loading />
      ) : (
        <Panel title={purchase ? "발주 목록" : "최신 시험 결과"}>
          <Table
            rows={data || []}
            columns={purchase ? purchaseColumns : fatColumns}
          />
        </Panel>
      )}
    </>
  );
}
