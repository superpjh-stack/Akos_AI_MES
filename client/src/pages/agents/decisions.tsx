import { useState, type FormEvent } from "react";
import { Scale } from "lucide-react";
import { Link } from "react-router-dom";
import { workspaceRequest } from "../../workspace/api";
import type { Evidence, Page } from "../../workspace/types";
import {
  Filters,
  Grid,
  Pager,
  Search,
  stamp,
  useFatFilters,
  useMutation,
} from "../fat/shared";
import { ReferenceInput } from "../process/reference";
import { LoadState, useProcessData } from "../process/shared";
import { Select, Sources } from "./shared";

const problemTypes = {
  delivery: "납기",
  quality: "품질",
  cost: "원가",
  production: "생산",
  other: "기타",
};
const sourceNames = {
  purchase_order: "발주",
  fat_result: "FAT 시험",
  work_plan: "작업 계획",
  process_result: "작업 실적",
  equipment_observation: "설비 관측",
};
type Option = {
  label: string;
  delivery_impact: string;
  quality_impact: string;
  cost_impact?: string;
};
const blank = (): Option => ({
  label: "",
  delivery_impact: "",
  quality_impact: "",
  cost_impact: "",
});
interface RecordRow {
  id: number;
  project_id: number;
  issue: string;
  problem_type: keyof typeof problemTypes;
  selected_option: string;
  options: Option[];
  is_synthetic: boolean;
  rationale: string;
  recorded_by: string;
  created_at: string;
  evidence: Evidence[];
}

export function AgentDecisions({
  writable,
  costs,
}: {
  writable: boolean;
  costs: boolean;
}) {
  const filters = useFatFilters();
  // This screen opens with demonstration records visible; explicit opt-out wins.
  const query = {
    ...filters.query,
    include_synthetic: filters.params.has("include_synthetic")
      ? filters.query.include_synthetic
      : true,
  };
  const state = {
    ...filters,
    query,
    controls: { ...filters.controls, value: query },
  };
  const { project_id, include_synthetic } = state.query;
  const [revision, setRevision] = useState(0);
  const response = useProcessData<Page<RecordRow>>(
    "/agents/decisions",
    {
      ...state.query,
      search: state.params.get("search"),
      problem_type: state.params.get("problem_type"),
    },
    revision,
  );
  return (
    <div className="purchase-workbench decision-workbench">
      <h1>의사결정 지원</h1>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">DECISION WORKSPACE</span>
          <h2>대안을 비교하고, 선택한 이유를 근거와 함께 남기세요.</h2>
          <p>문제 정의 → 납기·품질 영향 비교 → 원자료 연결 → 판단 기록</p>
          <small>
            담당자의 판단을 기록하는 화면입니다. 저장만으로 발주·생산·시험
            업무가 실행되지는 않습니다.
          </small>
        </div>
        <Scale size={46} aria-hidden="true" />
      </header>
      <div className="risk-sample-access">
        <div>
          <strong>
            {include_synthetic
              ? "실제·샘플 기록을 함께 조회합니다"
              : "실제 판단 기록만 조회합니다"}
          </strong>
          <span>
            샘플은 ‘가상’으로 표시됩니다. 실제 판단이나 실행 결과와 구분해
            확인하세요.
          </span>
        </div>
        <Link
          to={
            include_synthetic
              ? "/agents/decisions?include_synthetic=false"
              : "/agents/decisions?include_synthetic=true"
          }
        >
          {include_synthetic ? "실제 기록만 보기" : "샘플 포함 전체 기록 보기"}
        </Link>
      </div>
      <div className="alarm-summary">
        <article>
          <span>조회된 판단 기록</span>
          <strong>
            {response?.data?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>선택한 조건 전체 기준</small>
        </article>
        <article>
          <span>작성 대상</span>
          <strong>
            {project_id ? `프로젝트 #${project_id}` : "프로젝트 선택"}
          </strong>
          <small>
            {include_synthetic ? "가상 자료 포함" : "실제 자료 기준"}
          </small>
        </article>
        <article>
          <span>판단 기록의 필수 조건</span>
          <strong>대안 2개 이상</strong>
          <small>선택 이유와 원본 근거 1개 이상</small>
        </article>
      </div>
      <section className="panel">
        <h2>프로젝트 선택·검토 기록 조회</h2>
        <p className="muted">
          기간은 판단 기록의 작성일 기준입니다. 새 기록의 근거는 선택한
          프로젝트에서 찾습니다.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          <Select
            label="문제 유형 필터"
            value={state.params.get("problem_type") ?? ""}
            values={problemTypes}
            empty="전체"
            onChange={(v) => state.set("problem_type", v)}
          />
          <Search state={state} name="search" label="문제 검색" />
        </Filters>
      </section>
      {writable &&
        (project_id ? (
          <Editor
            key={project_id + String(include_synthetic)}
            pid={project_id}
            synthetic={include_synthetic}
            costs={costs}
            saved={() => setRevision((n) => n + 1)}
          />
        ) : (
          <div className="unified-answer-placeholder">
            <h2>새 판단 기록 시작하기</h2>
            <p>
              위에서 프로젝트를 선택하면 대안 비교와 근거 연결을 시작할 수
              있습니다.
            </p>
          </div>
        ))}
      {!writable && (
        <p className="notice">
          조회 권한으로 선택 대안·판단 이유·원자료 근거를 확인할 수 있습니다.
        </p>
      )}
      <div className="training-section-heading">
        <div>
          <h2>검토 기록</h2>
          <p className="muted">
            선택 결과와 이유를 먼저 확인하고, 대안 비교 내용을 펼쳐보세요.
          </p>
        </div>
        <button className="secondary" onClick={() => setRevision((n) => n + 1)}>
          기록 새로고침
        </button>
      </div>
      <LoadState response={response} />
      {response?.data && (
        <>
          {response.data.items.length === 0 && (
            <div className="panel">
              <h3>조건에 맞는 판단 기록이 없습니다</h3>
              <p>프로젝트·기간·문제 유형을 조정해 이전 판단을 찾아보세요.</p>
              <button className="secondary" onClick={state.reset}>
                조회 조건 초기화
              </button>
            </div>
          )}
          {response.data.items.map((r) => (
            <article key={r.id} className="panel decision-record">
              <h3>{r.issue}</h3>
              <p>
                {problemTypes[r.problem_type]} · 프로젝트 #{r.project_id}
                {r.is_synthetic && " · 가상"} · {r.recorded_by} ·{" "}
                {stamp(r.created_at)}
              </p>
              <div className="decision-outcome">
                <span>선택한 대안</span>
                <strong>{r.selected_option}</strong>
                <p>
                  <b>판단 이유</b> · {r.rationale}
                </p>
              </div>
              <details>
                <summary>대안 {r.options.length}개 비교 내용 펼치기</summary>
                <Grid
                  rows={r.options}
                  empty=""
                  columns={[
                    ["대안", (o) => o.label],
                    ["납기 영향", (o) => o.delivery_impact],
                    ["품질 영향", (o) => o.quality_impact],
                    ...(costs
                      ? ([
                          [
                            "원가 영향",
                            (o: Option) => o.cost_impact ?? "미기록",
                          ],
                        ] as [string, (o: Option) => string][])
                      : []),
                  ]}
                />
              </details>
              <h4>연결된 원자료 근거 · {r.evidence.length}건</h4>
              <Sources rows={r.evidence} />
            </article>
          ))}
          <Pager page={response.data} state={state} />
        </>
      )}
    </div>
  );
}
function Editor({
  pid,
  synthetic,
  costs,
  saved,
}: {
  pid: number;
  synthetic: boolean;
  costs: boolean;
  saved: () => void;
}) {
  const [problemType, setProblemType] = useState("other");
  const [issue, setIssue] = useState(""),
    [options, setOptions] = useState<Option[]>([blank(), blank()]),
    [chosen, choose] = useState("0"),
    [rationale, setRationale] = useState("");
  const [kind, setKind] = useState("purchase_order"),
    [sources, setSources] = useState<
      { kind: string; id: string; label: string }[]
    >([]);
  const action = useMutation();
  const names = options.map((o) => o.label.trim());
  const duplicate = names.some((name, i) => name && names.indexOf(name) !== i);
  const complete =
    issue.trim() &&
    rationale.trim() &&
    options.every(
      (o) =>
        o.label.trim() && o.delivery_impact.trim() && o.quality_impact.trim(),
    );
  function removeOption(index: number) {
    if (options.length <= 2) return;
    const selected = Number(chosen);
    setOptions(options.filter((_, i) => i !== index));
    choose(
      String(
        selected === index ? 0 : selected > index ? selected - 1 : selected,
      ),
    );
  }
  const update = (index: number, key: keyof Option, v: string) =>
    setOptions(options.map((o, i) => (i === index ? { ...o, [key]: v } : o)));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (action.pending || !complete || duplicate || !sources.length) return;
    action.save(async () => {
      await workspaceRequest("/agents/decisions", {}, "POST", {
        project_id: pid,
        include_synthetic: synthetic,
        issue: issue.trim(),
        problem_type: problemType,
        options: options.map((o) => ({
          label: o.label.trim(),
          delivery_impact: o.delivery_impact.trim(),
          quality_impact: o.quality_impact.trim(),
          cost_impact: o.cost_impact?.trim() || null,
        })),
        selected_option: options[Number(chosen)].label.trim(),
        rationale: rationale.trim(),
        evidence_ids: sources.map(({ kind, id }) => ({ kind, id: Number(id) })),
      });
      setProblemType("other");
      setIssue("");
      setOptions([blank(), blank()]);
      choose("0");
      setRationale("");
      setSources([]);
      saved();
    }, "판단 기록을 저장했습니다.");
  }
  return (
    <form className="panel decision-editor" onSubmit={submit}>
      <h2>새 판단 기록</h2>
      <p className="muted">
        프로젝트 #{pid} · 비교 내용은 담당자가 확인한 사실과 예상 영향을 구분해
        작성하세요.
      </p>
      <fieldset className="decision-form-body" disabled={action.pending}>
        <h3>1. 어떤 문제를 결정해야 하나요?</h3>
        <Select
          label="검토 문제 유형"
          value={problemType}
          values={problemTypes}
          onChange={setProblemType}
        />
        <label className="field">
          검토할 문제
          <input
            required
            placeholder="예: 핵심 자재 입고 지연에 대응할 방법 결정"
            value={issue}
            onChange={(e) => setIssue(e.target.value)}
          />
        </label>
        <h3>2. 가능한 대안을 나란히 비교하세요</h3>
        <p className="muted">
          납기와 품질에 미치는 영향을 구체적으로 적으세요. 확인되지 않은 영향은
          ‘추가 확인 필요’로 남길 수 있습니다.
        </p>
        <div className="decision-option-grid">
          {options.map((o, i) => (
            <fieldset
              key={i}
              className={
                Number(chosen) === i
                  ? "decision-option selected"
                  : "decision-option"
              }
            >
              <legend>대안 {i + 1}</legend>
              {(
                [
                  ["label", "대안 이름"],
                  ["delivery_impact", "납기 영향"],
                  ["quality_impact", "품질 영향"],
                  ["cost_impact", "원가 영향 (선택)"],
                ] as const
              )
                .filter(([key]) => costs || key !== "cost_impact")
                .map(([key, label]) => (
                  <label className="field" key={key}>
                    {label}
                    <input
                      required={key !== "cost_impact"}
                      placeholder={
                        key === "label"
                          ? "예: 기존 공급사 납기 조정"
                          : "영향과 확인 근거를 입력하세요"
                      }
                      value={o[key] ?? ""}
                      onChange={(e) => update(i, key, e.target.value)}
                    />
                  </label>
                ))}
              <div className="actions">
                <button
                  type="button"
                  className="secondary"
                  aria-pressed={Number(chosen) === i}
                  onClick={() => choose(String(i))}
                >
                  {Number(chosen) === i
                    ? `대안 ${i + 1} 선택됨`
                    : `대안 ${i + 1} 선택`}
                </button>
                {options.length > 2 && (
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`대안 ${i + 1} 삭제`}
                    onClick={() => removeOption(i)}
                  >
                    대안 삭제
                  </button>
                )}
              </div>
            </fieldset>
          ))}
        </div>
        {duplicate && (
          <p role="alert">
            대안 이름이 중복됩니다. 서로 구분할 수 있도록 이름을 바꿔주세요.
          </p>
        )}
        {options.length < 10 && (
          <button
            type="button"
            onClick={() => setOptions([...options, blank()])}
          >
            대안 추가
          </button>
        )}
        <h3>3. 선택한 대안과 판단 이유를 남기세요</h3>
        <Select
          label="선택 대안"
          value={chosen}
          onChange={choose}
          values={Object.fromEntries(
            options.map((o, i) => [String(i), o.label || "대안 " + (i + 1)]),
          )}
        />
        <label className="field">
          검토 메모
          <textarea
            required
            placeholder="선택한 이유, 수용할 위험, 실행 전 확인할 사항을 적어주세요."
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
          />
        </label>
        <h3>4. 판단에 사용한 원자료를 연결하세요</h3>
        <p className="muted">
          선택한 프로젝트의 발주·시험·작업 기록을 근거로 추가합니다. 최대
          50개까지 연결할 수 있습니다.
        </p>
        <Select
          label="근거 종류"
          values={sourceNames}
          value={kind}
          onChange={setKind}
        />
        <ReferenceInput
          key={kind}
          path="/agents/decisions/evidence"
          label="원본 근거 추가"
          disabled={action.pending || sources.length >= 50}
          optional
          value=""
          query={{
            kind,
            project_id: String(pid),
            include_synthetic: synthetic,
          }}
          onChange={(r) => {
            if (
              r &&
              sources.length < 50 &&
              !sources.some((s) => s.kind === kind && s.id === String(r.id))
            )
              setSources([
                ...sources,
                { kind, id: String(r.id), label: r.label },
              ]);
          }}
        />
        <p aria-live="polite">
          연결된 근거 {sources.length}개
          {!sources.length && " · 저장하려면 원본 근거를 하나 이상 추가하세요."}
        </p>
        <ul className="decision-source-list">
          {sources.map((s) => (
            <li key={s.kind + s.id}>
              {s.label}{" "}
              <button
                type="button"
                onClick={() => setSources(sources.filter((o) => o !== s))}
              >
                제거
              </button>
            </li>
          ))}
        </ul>
        <div className="decision-save-summary">
          <strong>
            선택 대안: {options[Number(chosen)].label || "이름을 입력하세요"}
          </strong>
          <span>
            비교 대안 {options.length}개 · 원자료 근거 {sources.length}개
          </span>
          <p>
            저장 후 검토 기록에서 확인할 수 있습니다. 현재 검색 조건에 맞지
            않으면 기록 목록에 보이지 않을 수 있습니다.
          </p>
        </div>
        {!complete && (
          <p className="muted">
            문제·대안 이름·납기 및 품질 영향·검토 메모를 입력하면 저장할 수
            있습니다.
          </p>
        )}
        <button
          className="primary"
          disabled={action.pending || !sources.length || !complete || duplicate}
        >
          {action.pending ? "판단 기록 저장 중…" : "판단 기록 저장"}
        </button>
      </fieldset>
      {action.feedback}
    </form>
  );
}
