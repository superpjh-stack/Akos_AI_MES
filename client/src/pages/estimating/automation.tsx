import { useEffect, useState } from "react";
import { ArrowRight, Check, Layers3, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { can, money, request, type Row } from "../../api";
import {
  Badge,
  ErrorBox,
  Head,
  Loading,
  Panel,
  useData,
} from "../../components/common";
import { QuoteReview } from "./automation-review";
import { Calculation } from "./breakdown";
import { QuoteBom } from "./automation-bom";
import { QuoteConditions, QuoteItems } from "./editor";
import { positive, QuotePicker, useEstimatingQuery } from "./selection";

import { itemIssues, SuggestionPreview } from "./automation-guide";

const steps = ["설비 조건", "품목 · BOM", "자동 산출", "검토 · 저장"];
const newDraft = () => ({
  project: { name: "", customer: "", industry: "", requested_days: null },
  items: [],
});

export function QuoteAutomation({ user }: { user: Row }) {
  const { params } = useEstimatingQuery();
  const id = positive(params.get("quote_id"));
  const projectId = positive(params.get("project_id"));
  return (
    <div className="production-workbench automation-workbench">
      <Head
        title="제품별 견적자동화AI"
        sub="설비 조건과 품목을 입력하고 표준 계산식으로 산출한 금액을 검토합니다."
      />
      {id ? (
        <LoadedAutomation key={id} id={id} user={user} />
      ) : projectId ? (
        <ProjectAutomation key={projectId} id={projectId} user={user} />
      ) : (
        <Automation key="new" user={user} />
      )}
    </div>
  );
}

function ProjectAutomation({ id, user }: { id: number; user: Row }) {
  const project = useData<Row>(`/projects/${id}`);
  if (project.busy) return <Loading />;
  if (!project.data) return (
    <>
      <ErrorBox message={project.error} />
      <button className="secondary" onClick={project.reload}>프로젝트 다시 불러오기</button>
    </>
  );
  return <Automation initial={{ ...newDraft(), project_id: id, project: project.data,
    is_synthetic: project.data.is_synthetic }} user={user} />;
}

function LoadedAutomation({ id, user }: { id: number; user: Row }) {
  const quote = useData<Row>(`/quotes/${id}`);
  if (quote.busy) return <Loading />;
  return quote.data ? (
    <Automation initial={quote.data} user={user} />
  ) : (
    <>
      <ErrorBox message={quote.error} />
      <button className="secondary" onClick={quote.reload}>
        견적 다시 불러오기
      </button>
    </>
  );
}

function Automation({ initial, user }: { initial?: Row; user: Row }) {
  const { params, update } = useEstimatingQuery();
  const synthetic = params.get("include_synthetic") === "true";
  const [draft, setDraft] = useState<Row>(() => initial || newDraft());
  const [step, setStep] = useState(initial?.status === "confirmed" ? 3 : 0);
  const [dirty, setDirty] = useState(false);
  const [working, setWorking] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [failure, setFailure] = useState("");
  const [message, setMessage] = useState("");
  const [picker, setPicker] = useState(false);
  const [proposal, setProposal] = useState<{
    response: Row;
    index: number;
  } | null>(null);
  const codes = useData<Row>("/codes");
  const settings = useData<Row>("/settings");
  const edit = draft.status !== "confirmed" && can(user, "quotes");
  const hasLines = draft.items.some((item: Row) => item.lines.length);
  const projectComplete = Boolean(
    draft.project.name?.trim() &&
    draft.project.customer?.trim() &&
    draft.project.industry?.trim(),
  );

  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  function change(updateDraft: (value: Row) => void) {
    setDraft((previous) => {
      const next = structuredClone(previous);
      updateDraft(next);
      return next;
    });
    setDirty(true);
    setPreview(null);
    setMessage("");
  }

  async function action(run: () => Promise<void>, success = "") {
    setWorking(true);
    setFailure("");
    setMessage("");
    try {
      await run();
      setMessage(success);
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setWorking(false);
    }
  }

  function calculate() {
    return action(async () => {
      const result = await request<Row>("/quotes/calculate", "POST", draft);
      setPreview(result);
      setStep(2);
    });
  }

  function save() {
    return action(async () => {
      const saved = draft.id
        ? await request<Row>(`/quotes/${draft.id}`, "PUT", draft)
        : await request<Row>("/quotes", "POST", draft);
      setDraft(saved);
      setDirty(false);
      setPreview(null);
    }, "견적을 저장했습니다.");
  }

  function suggest(item: Row, index: number) {
    const prefix = draft.id ? `/quotes/${draft.id}` : "/quotes";
    return action(async () => {
      const response = await request<Row>(
        `${prefix}/suggest-lines?include_synthetic=${synthetic}`,
        "POST",
        item,
      );
      if (!response.lines.length)
        throw new Error("이 설비 유형의 확정 견적 내역이 없습니다.");
      setProposal({ response, index });
    });
  }

  const previousTotal = draft.totals;
  const shown =
    preview ||
    (!dirty && previousTotal
      ? {
          ...previousTotal,
          items: draft.items.map((item: Row) => ({
            name: item.name,
            quantity: item.quantity,
            ...item.calc,
          })),
        }
      : null);

  const missingProject = [
    ["name", "프로젝트명"],
    ["customer", "고객사"],
    ["industry", "산업군"],
  ]
    .filter(([key]) => !draft.project[key]?.trim())
    .map(([, label]) => label);
  const pendingItems = draft.items.flatMap((item: Row, index: number) =>
    itemIssues(item).map((issue) => `품목 ${index + 1}: ${issue}`),
  );
  const itemsReady = hasLines && pendingItems.length === 0;
  const completed = [
    projectComplete,
    itemsReady,
    !!shown,
    !!draft.id && !dirty,
  ];
  const guidance =
    step === 0
      ? missingProject.length
        ? `다음 단계에 필요: ${missingProject.join(" · ")}`
        : "기본 정보가 준비되었습니다. 품목 입력으로 진행하세요."
      : step === 1
        ? !draft.items.length
          ? "품목 추가를 눌러 첫 제품을 등록하세요."
          : pendingItems.length
            ? pendingItems.join(" / ")
            : "품목과 내역이 준비되었습니다. 자동 산출로 금액을 확인하세요."
        : step === 2
          ? shown
            ? "금액과 내역을 확인한 뒤 산출 검토로 진행하세요."
            : "입력이 변경되었습니다. 자동 산출을 다시 실행하세요."
          : draft.status === "confirmed"
            ? "확정 완료 · 견적서 Excel을 내려받을 수 있습니다."
            : dirty || !draft.id
              ? "먼저 저장하세요. 저장 후 AI 예측과 견적 확정을 진행할 수 있습니다."
              : "저장 완료 · AI 예측을 검토하고 담당자 권한으로 확정하세요.";
  return (
    <>
      <header className="automation-hero">
        <div>
          <span className="automation-eyebrow">
            <Sparkles size={15} /> QUOTE WORKSPACE
          </span>
          <h2>{draft.project.name || "다음 견적을 완성하는 작업 공간"}</h2>
          <p>
            {draft.project.customer
              ? `${draft.project.customer} · ${draft.project.industry || "산업군 입력 전"}`
              : "제품의 조건을 입력하고, 근거 있는 내역으로 견적을 완성하세요."}
          </p>
        </div>
        <div className="automation-progress">
          <strong>
            {String(step + 1).padStart(2, "0")}
            <span> / 04</span>
          </strong>
          <span>{steps[step]}</span>
        </div>
      </header>
      <div className="actions automation-toolbar">
        {draft.id && (
          <Link to={`/quotes/${draft.id}`}>저장된 견적 #{draft.id}</Link>
        )}
        {draft.is_synthetic && <Badge value="가상 데이터" />}
        {dirty && <Badge value="저장 전 변경" />}
        <button
          type="button"
          className="secondary"
          disabled={dirty || working}
          aria-expanded={picker}
          onClick={() => setPicker(!picker)}
        >
          저장된 초안 이어서 작성
        </button>
        {draft.id && !dirty && (
          <button
            className="secondary"
            type="button"
            disabled={working}
            onClick={() => {
              if (params.has("quote_id")) update({ quote_id: null });
              else {
                setDraft(newDraft());
                setPicker(false);
                setStep(0);
                setPreview(null);
                setMessage("");
                setFailure("");
              }
            }}
          >
            새 견적 작성
          </button>
        )}
      </div>
      {picker && !dirty && (
        <QuotePicker
          title="저장된 초안"
          showSyntheticToggle={false}
          status="draft"
          onSelect={(id) => {
            update({ quote_id: id });
            setPicker(false);
          }}
          disabled={working}
        />
      )}
      <ol className="quote-steps" aria-label="견적 작성 단계">
        {steps.map((label, index) => (
          <li key={label} aria-current={step === index ? "step" : undefined}>
            <button
              disabled={
                working ||
                (index > 0 && !projectComplete) ||
                (index > 1 && !shown)
              }
              onClick={() => setStep(index)}
            >
              <span className="automation-step-number">
                {completed[index] ? (
                  <Check size={18} />
                ) : (
                  String(index + 1).padStart(2, "0")
                )}
              </span>
              <span className="automation-step-label">
                {label}
                <small>
                  {completed[index]
                    ? "완료"
                    : step === index
                      ? "작성 중"
                      : "대기"}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="production-notice automation-guidance" aria-live="polite">
        {guidance}
      </p>
      <ErrorBox message={failure || codes.error || settings.error} />
      {(codes.error || settings.error) && (
        <button
          className="secondary"
          onClick={() => {
            codes.reload();
            settings.reload();
          }}
        >
          기준정보 다시 불러오기
        </button>
      )}
      <div className="automation-layout">
        <section className="automation-content" aria-label="견적 입력 및 검토">
          {message && (
            <div className="notice success" role="status">
              {message}
            </div>
          )}
          {step === 0 && (
            <>
              <div className="automation-stage-intro">
                <span className="automation-eyebrow">01 / PROJECT BRIEF</span>
                <h2>어떤 프로젝트의 견적인가요?</h2>
                <p>
                  프로젝트명, 고객사, 산업군을 입력하면 제품 구성을 시작할 수
                  있습니다.
                </p>
              </div>
              <Panel title="프로젝트 기본 정보">
                <div className="form-grid padded">
                  {[
                    ["name", "프로젝트명", "text"],
                    ["customer", "고객사", "text"],
                    ["requested_days", "요청 소요일", "number"],
                  ].map(([key, label, type]) => (
                    <label className="field" key={key}>
                      <span>{label}</span>
                      <input
                        type={type}
                        min={type === "number" ? 0 : undefined}
                        value={draft.project[key] ?? ""}
                        disabled={!edit || working}
                        onChange={(e) =>
                          change(
                            (d) =>
                              (d.project[key] =
                                type === "number"
                                  ? e.target.value === ""
                                    ? null
                                    : Number(e.target.value)
                                  : e.target.value),
                          )
                        }
                      />
                    </label>
                  ))}
                  <label className="field">
                    <span>산업군</span>
                    <select
                      value={draft.project.industry}
                      disabled={!edit || working}
                      onChange={(e) =>
                        change((d) => (d.project.industry = e.target.value))
                      }
                    >
                      <option value="">선택</option>
                      {Array.from(
                        new Set<string>(
                          [
                            ...(codes.data?.industry || []),
                            draft.project.industry,
                          ].filter(Boolean),
                        ),
                      ).map((industry) => (
                        <option key={industry}>{industry}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </Panel>
              <details className="panel automation-optional">
                <summary>설치 조건 · 필요한 경우 입력</summary>
                <div className="form-grid">
                  <label className="field">
                    <span>설치 국가</span>
                    <input
                      value={draft.project.install_country || ""}
                      disabled={!edit || working}
                      onChange={(e) =>
                        change(
                          (d) => (d.project.install_country = e.target.value),
                        )
                      }
                    />
                  </label>
                  <label className="field">
                    <span>설치 거리 (km)</span>
                    <input
                      type="number"
                      min="0"
                      value={draft.project.install_distance_km ?? ""}
                      disabled={!edit || working}
                      onChange={(e) =>
                        change(
                          (d) =>
                            (d.project.install_distance_km =
                              e.target.value === ""
                                ? null
                                : Number(e.target.value)),
                        )
                      }
                    />
                  </label>
                  {[
                    ["install_included", "설치 포함"],
                    ["install_overseas", "해외 설치"],
                    ["electrical_included", "전장 포함"],
                    ["free_issue", "사급 포함"],
                  ].map(([key, label]) => (
                    <label className="check" key={key}>
                      <input
                        type="checkbox"
                        checked={Boolean(draft.project[key])}
                        disabled={!edit || working}
                        onChange={(e) =>
                          change((d) => (d.project[key] = e.target.checked))
                        }
                      />{" "}
                      {label}
                    </label>
                  ))}
                </div>
              </details>
              <details className="automation-optional">
                <summary>견적 조건 · 납품 소요일·이윤율·NEGO</summary>
                <QuoteConditions
                  draft={draft}
                  change={change}
                  edit={edit}
                  working={working}
                />
              </details>
            </>
          )}
          {step === 1 && (
            <>
              <div className="automation-stage-intro">
                <span className="automation-eyebrow">02 / PRODUCT BUILDER</span>
                <h2>제품별 규격과 견적 내역을 채우세요</h2>
                <p>
                  직접 입력하거나 ‘유사 품목 내역 제안’으로 과거 확정 견적을
                  참고할 수 있습니다. 제안은 검토 후 적용합니다.
                </p>
              </div>
              {!draft.items.length && (
                <div className="automation-empty">
                  <Layers3 size={34} />
                  <h3>첫 제품부터 시작하세요</h3>
                  <p>
                    아래 ‘품목 추가’를 누르고 제품 규격을 입력하세요.
                    <br />
                    내역은 직접 작성하거나 과거 확정 견적의 AI 제안을 활용할 수
                    있습니다.
                  </p>
                  <div>
                    <span>01 제품 규격</span>
                    <ArrowRight size={14} />
                    <span>02 내역 구성</span>
                    <ArrowRight size={14} />
                    <span>03 금액 산출</span>
                  </div>
                </div>
              )}
              <QuoteItems
                draft={draft}
                change={change}
                edit={edit}
                working={working}
                codes={codes.data}
                suggest={suggest}
              />
              <QuoteBom
                quote={draft}
                editable={edit && !dirty}
                onBusy={setWorking}
                onUpdate={setDraft}
              />
            </>
          )}
          {step >= 2 && (
            <>
              <Calculation
                totals={shown}
                draft={draft}
                settings={settings.data}
              />
              {step === 3 && (
                <QuoteReview
                  draft={draft}
                  user={user}
                  dirty={dirty}
                  working={working}
                  calculated={!!shown}
                  failure={failure}
                  onSave={save}
                  onUpdate={setDraft}
                  action={action}
                />
              )}
            </>
          )}
          <div className="actions">
            {step > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={working}
                onClick={() => setStep(step - 1)}
              >
                {steps[step - 1]}로 돌아가기
              </button>
            )}
            {step === 0 && (
              <button
                type="button"
                className="primary"
                disabled={!projectComplete || working}
                onClick={() => setStep(1)}
              >
                품목 입력
              </button>
            )}
            {step === 1 && (
              <button
                type="button"
                className="primary"
                disabled={working || !itemsReady}
                onClick={edit ? calculate : () => setStep(2)}
              >
                자동 산출
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                className="primary"
                disabled={working || !shown}
                onClick={() => setStep(3)}
              >
                산출 검토
              </button>
            )}
          </div>
        </section>
        <aside className="automation-summary">
          <span className="automation-eyebrow">LIVE ESTIMATE</span>
          <h2>현재 견적</h2>
          <p>{draft.project.name || "프로젝트명 미입력"}</p>
          <dl>
            <dt>품목 / 내역</dt>
            <dd>
              {draft.items.length}개 /{" "}
              {draft.items.reduce(
                (n: number, item: Row) => n + (item.lines?.length || 0),
                0,
              )}
              건
            </dd>
            <dt>산출 금액</dt>
            <dd className="automation-total">
              {shown ? money(shown.total_amount) : "산출 필요"}
            </dd>
            <dt>저장 상태</dt>
            <dd>
              {dirty
                ? "저장 전 변경"
                : draft.id
                  ? draft.status === "confirmed"
                    ? "확정 완료"
                    : "저장 완료"
                  : "아직 저장하지 않음"}
            </dd>
          </dl>
          <p className="production-muted">
            {step === 0
              ? "다음: 품목 입력"
              : step === 1
                ? "다음: 자동 산출"
                : step === 2
                  ? "다음: 산출 검토"
                  : "다음: 저장·확정·출력"}
          </p>
          {step < 3 && (
            <button
              className="automation-next"
              disabled={
                working ||
                (step === 0
                  ? !projectComplete
                  : step === 1
                    ? !itemsReady
                    : !shown)
              }
              onClick={() =>
                step === 1 && edit ? calculate() : setStep(step + 1)
              }
            >
              {step === 0
                ? "제품 구성 시작"
                : step === 1
                  ? "견적 금액 계산"
                  : "저장 단계로 이동"}
              <ArrowRight size={18} />
            </button>
          )}
          {step === 2 && edit && (
            <button
              className="secondary"
              disabled={working || !itemsReady}
              onClick={calculate}
            >
              다시 산출
            </button>
          )}
        </aside>
      </div>
      {proposal && (
        <SuggestionPreview
          proposal={proposal.response}
          item={draft.items[proposal.index]}
          close={() => setProposal(null)}
          apply={() => {
            change((next) => {
              next.items[proposal.index].lines = proposal.response.basis
                ?.is_synthetic
                ? proposal.response.lines.map((line: Row) => ({
                    ...line,
                    spec: `[가상 참고 내역] ${line.spec || ""}`.trim(),
                  }))
                : proposal.response.lines;
              next.items[proposal.index].suggestion = proposal.response.basis;
            });
            setProposal(null);
          }}
        />
      )}
    </>
  );
}
