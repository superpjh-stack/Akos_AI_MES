import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, RefreshCw } from "lucide-react";
import { money, type Row } from "../../api";
import { Badge, ErrorBox, Loading, useData } from "../../components/common";
import { ProductionDialog } from "../dashboard/production-detail";
import { bomCount, measured, percent } from "./format";
import { positive, QuotePicker, useEstimatingQuery } from "./selection";
import { CandidateMatrix, FeatureComparison } from "./similar-comparison";

export function SimilarProjects() {
  const { params, update } = useEstimatingQuery();
  const [changing, setChanging] = useState(false);
  const id = positive(params.get("quote_id"));
  const synthetic = params.get("include_synthetic") === "true";
  return (
    <div className="production-workbench similar-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">ESTIMATING · REFERENCE PROJECTS</p>
          <h1>유사프로젝트조회</h1>
          <p>이번 견적과 닮은 과거 사례를 찾아 원가와 납기를 비교하세요.</p>
        </div>
      </header>
      <ol className="similar-steps" aria-label="비교 순서">
        <li>1. 기준 견적 선택</li>
        <li>2. 참고 후보 선택 · 최대 3개</li>
        <li>3. 차이 확인 후 예측으로 이동</li>
      </ol>
      {(!id || changing) && (
        <section aria-label="기준 견적 검색">
          <QuotePicker
            title="1. 기준 견적 선택"
            showSyntheticToggle={false}
            layout="cards"
            onSelect={(quoteId) => {
              update({ quote_id: quoteId });
              setChanging(false);
            }}
          />
          {id && (
            <button className="secondary" onClick={() => setChanging(false)}>
              기존 견적으로 돌아가기
            </button>
          )}
        </section>
      )}
      {!id ? (
        <section className="production-onboarding">
          <div>
            <h2>비교할 견적을 먼저 선택하세요</h2>
            <p>
              저장된 장비 구성·규모·BOM·원가를 바탕으로 과거 프로젝트를
              찾습니다. 선택 후 기준 내용과 후보가 표시됩니다.
            </p>
          </div>
          <Link
            className="secondary"
            to={`/estimating/quotes${synthetic ? "?include_synthetic=true" : ""}`}
          >
            견적 관리 열기
          </Link>
        </section>
      ) : (
        <SimilarCandidates
          key={`${id}:${synthetic}`}
          id={id}
          synthetic={synthetic}
          changeBasis={() => setChanging(true)}
        />
      )}
    </div>
  );
}
function SimilarCandidates({
  id,
  synthetic,
  changeBasis,
}: {
  id: number;
  synthetic: boolean;
  changeBasis: () => void;
}) {
  const basis = useData<Row>(`/quotes/${id}`);
  const candidates = useData<Row[]>(
    `/quotes/${id}/similar?include_synthetic=${synthetic}`,
  );
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [detail, setDetail] = useState<Row | null>(null);
  const [notice, setNotice] = useState("");
  const rows = candidates.data || [];
  const selected = rows.filter((row) => chosen.includes(row.project_id));
  const next = `/estimating/predictions?quote_id=${id}${synthetic ? "&include_synthetic=true" : ""}`;
  function refresh() {
    setChosen([]);
    setDetail(null);
    setNotice("");
    basis.reload();
    candidates.reload();
  }
  function toggle(row: Row) {
    if (chosen.includes(row.project_id)) {
      setChosen(chosen.filter((value) => value !== row.project_id));
      setNotice("");
    } else if (chosen.length < 3) {
      setChosen([...chosen, row.project_id]);
      setNotice("");
    } else
      setNotice(
        "후보는 최대 3개까지 비교할 수 있습니다. 선택한 후보를 해제한 뒤 추가하세요.",
      );
  }
  return (
    <>
      <ErrorBox message={basis.error || candidates.error} />
      {(basis.error || candidates.error) && (
        <button className="secondary" onClick={refresh}>
          비교 자료 다시 불러오기
        </button>
      )}
      {basis.busy && <Loading />}
      {basis.data && (
        <section className="panel similar-baseline">
          <div className="panel-title">
            <div>
              <span className="similar-section-kicker">선택한 기준 견적</span>
              <h2>이 견적과 비교합니다</h2>
              <Link
                to={`/quotes/${id}${synthetic ? "?include_synthetic=true" : ""}`}
              >
                {basis.data.project.project_code} · {basis.data.project.name} ·
                v{basis.data.version}
              </Link>
              {basis.data.is_synthetic && <Badge value="가상 데이터" />}
            </div>
            <div className="similar-baseline-actions">
              <button className="primary" onClick={changeBasis}>
                견적 변경
              </button>
              <button className="secondary" onClick={refresh}>
                <RefreshCw size={16} /> 새로고침
              </button>
            </div>
          </div>
          <dl className="production-facts">
            <div>
              <dt>장비 구성</dt>
              <dd>
                {Array.from(
                  new Set(
                    (basis.data.items || []).map(
                      (item: Row) => item.equipment_type,
                    ),
                  ),
                ).join(", ") || "미확인"}
              </dd>
            </div>
            <div>
              <dt>BOM</dt>
              <dd>{bomCount(basis.data.bom?.rows, basis.data.bom?.state)}</dd>
            </div>
            <div>
              <dt>양식 원가</dt>
              <dd>{money(basis.data.totals?.formula_cost)}</dd>
            </div>
            <div>
              <dt>견적 납기</dt>
              <dd>{measured(basis.data.delivery_days, "일")}</dd>
            </div>
          </dl>
          <p className="production-muted">
            기준 견적을 바꾸면 후보 선택이 초기화됩니다. 입력값을 수정하려면
            기준 견적을 열어 저장한 후 다시 조회하세요.
          </p>
        </section>
      )}
      {!candidates.busy && rows.length > 0 && (
        <aside className="similar-selection-bar" aria-label="비교할 프로젝트">
          <div>
            <strong>비교 선택 {selected.length} / 3</strong>
            <small>최대 3개를 나란히 비교할 수 있습니다.</small>
          </div>
          <div className="similar-selected-chips">
            {selected.length ? (
              selected.map((row) => (
                <button
                  key={row.project_id}
                  className="secondary"
                  aria-label={`${row.name} 선택 목록에서 제거`}
                  onClick={() => toggle(row)}
                >
                  {row.name}
                  <span aria-hidden="true"> ×</span>
                </button>
              ))
            ) : (
              <span>아래 후보에서 ‘비교에 추가’를 누르세요.</span>
            )}
          </div>
          <button
            className="primary"
            disabled={!selected.length || !basis.data}
            onClick={() => {
              comparisonHeading.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              });
              comparisonHeading.current?.focus({ preventScroll: true });
            }}
          >
            선택한 {selected.length}개 비교하기
          </button>
          {notice && (
            <p role="status" className="similar-limit-notice">
              {notice}
            </p>
          )}
        </aside>
      )}
      <section className="panel similar-candidates">
        <div className="panel-title">
          <div>
            <h2>2. 참고할 후보 고르기</h2>
            <p className="production-muted">
              장비 구성과 규모가 얼마나 가까운지 확인하고, 원가·납기를
              비교하세요.
            </p>
          </div>
          <span className="similar-result-count">
            {candidates.busy ? "후보 찾는 중…" : `${rows.length}개 후보`}
          </span>
        </div>
        <details className="similar-ranking-help">
          <summary>유사도와 표시 순서는 어떻게 정해지나요?</summary>
          <p>
            유사도는 저장된 특징값의 가까운 정도이며 성공 확률이 아닙니다. 60%
            이상인 실제 사례를 먼저, 나머지는 유사도순으로 표시합니다. 원가·납기
            차이는 기준 견적과 후보 견적의 같은 항목을 비교합니다.
          </p>
        </details>
        {candidates.busy ? (
          <Loading />
        ) : !candidates.error && !rows.length ? (
          <div className="production-empty">
            <h3>비교할 과거 사례가 없습니다</h3>
            <p>
              다른 기준 견적을 선택하거나 과거 견적 자료를 확인하세요. 견적
              항목이 있는 다른 프로젝트가 비교 대상입니다.
            </p>
            <div className="similar-empty-actions">
              <button className="primary" onClick={changeBasis}>
                다른 기준 견적 선택
              </button>
              <Link
                to={`/estimating/quotes${synthetic ? "?include_synthetic=true" : ""}`}
              >
                견적 자료 확인
              </Link>
            </div>
            {!synthetic && (
              <p>
                화면 체험용 자료를 찾으시나요? 상단의 ‘샘플 데이터 포함’을
                켜세요.
              </p>
            )}
          </div>
        ) : (
          <div className="similar-card-grid">
            {rows.map((row) => (
              <article
                className={`similar-card ${chosen.includes(row.project_id) ? "selected" : ""}`}
                key={row.project_id}
              >
                <div className="panel-title">
                  <span className="similar-score">
                    유사도 {percent(row.similarity)}
                  </span>
                  <Badge value={row.is_synthetic ? "샘플" : "실제"} />
                </div>
                <div className="similar-score-track" aria-hidden="true">
                  <span
                    style={{
                      width: `${Math.max(0, Math.min(100, Number(row.similarity || 0) * 100))}%`,
                    }}
                  />
                </div>
                <h3>
                  <Link
                    to={`/projects/${row.project_id}${row.is_synthetic ? "?include_synthetic=true" : ""}`}
                  >
                    {row.project_code} · {row.name}
                  </Link>
                </h3>
                <p>
                  {row.customer || "고객 미확인"} ·{" "}
                  {row.equipment_type || "장비 미확인"} ·{" "}
                  {measured(row.total_units, "대")}
                </p>
                <p>
                  <strong>비슷한 점</strong>{" "}
                  {(row.closest || []).join(", ") || "산정 근거 없음"}
                </p>
                <p>
                  <strong>차이가 큰 점</strong>{" "}
                  {(row.farthest || []).join(", ") ||
                    "산정된 특징에서 차이 없음"}
                </p>
                <dl className="production-facts">
                  <div>
                    <dt>양식 원가</dt>
                    <dd>{money(row.formula_cost)}</dd>
                    <small className="similar-delta">
                      {difference(
                        row.formula_cost,
                        basis.data?.totals?.formula_cost,
                        "원",
                      )}
                    </small>
                  </div>
                  <div>
                    <dt>정산 원가</dt>
                    <dd>{money(row.actual_cost)}</dd>
                  </div>
                  <div>
                    <dt>견적 납기</dt>
                    <dd>{measured(row.quoted_days, "일")}</dd>
                    <small className="similar-delta">
                      {difference(
                        row.quoted_days,
                        basis.data?.delivery_days,
                        "일",
                      )}
                    </small>
                  </div>
                  <div>
                    <dt>실제 소요일</dt>
                    <dd>{measured(row.actual_days, "일")}</dd>
                  </div>
                </dl>
                <div className="similar-card-actions">
                  <button
                    className={
                      chosen.includes(row.project_id) ? "primary" : "secondary"
                    }
                    aria-pressed={chosen.includes(row.project_id)}
                    aria-label={`${row.name} 비교 ${chosen.includes(row.project_id) ? "해제" : "선택"}`}
                    onClick={() => toggle(row)}
                  >
                    {chosen.includes(row.project_id)
                      ? "비교 선택됨 · 해제"
                      : "비교에 추가"}
                  </button>
                  <button className="secondary" onClick={() => setDetail(row)}>
                    차이·근거 보기
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <section
        className="panel similar-comparison-panel"
        aria-label="선택 후보 비교"
      >
        <div className="panel-title">
          <div>
            <h2 ref={comparisonHeading} tabIndex={-1}>
              3. 기준 견적과 나란히 비교
            </h2>
            <p>
              선택 {selected.length} / 3개 · 실제 데이터와 가상 사례를 구분해
              확인하세요.
            </p>
          </div>
          {selected.length > 0 && (
            <button
              className="secondary"
              onClick={() => {
                setChosen([]);
                setNotice("");
              }}
            >
              선택 모두 해제
            </button>
          )}
        </div>
        {selected.length && basis.data ? (
          <CandidateMatrix basis={basis.data} rows={selected} />
        ) : (
          <p className="production-empty">
            위 후보에서 ‘비교에 추가’를 눌러 최대 3개를 선택하세요.
          </p>
        )}
        <div className="similar-next">
          <p>
            비교를 마쳤다면 기준 견적의 저장된 입력값으로 원가·납기를
            예측하세요.
          </p>
          {basis.data && (
            <Link className="primary" to={next}>
              기준 견적으로 원가·납기 예측 <ArrowRight size={16} />
            </Link>
          )}
        </div>
      </section>
      {detail && (
        <ProductionDialog
          title={`${detail.name} · 차이와 근거`}
          close={() => setDetail(null)}
        >
          <p>
            {detail.project_code} · 유사도 {percent(detail.similarity)} ·{" "}
            {detail.is_synthetic ? "가상 사례" : "실제 사례"}
          </p>
          <p className="production-muted">
            차이가 큰 특징부터 표시합니다. 특징 거리가 0이면 같고 1에 가까울수록
            차이가 큽니다. 미입력 등으로 계산하지 못한 특징은 산정 제외로
            표시합니다.
          </p>
          <FeatureComparison row={detail} />
          <div className="project-links">
            <Link
              className="primary"
              to={`/quotes/${detail.quote_id}${detail.is_synthetic ? "?include_synthetic=true" : ""}`}
            >
              근거 견적 열기
            </Link>
            <Link
              to={`/projects/${detail.project_id}${detail.is_synthetic ? "?include_synthetic=true" : ""}`}
            >
              프로젝트 이력 열기
            </Link>
            <Link
              to={`/projects/${detail.project_id}?tab=documents${detail.is_synthetic ? "&include_synthetic=true" : ""}`}
            >
              관련 자료실
            </Link>
          </div>
        </ProductionDialog>
      )}
    </>
  );
}

export function difference(
  candidate: unknown,
  baseline: unknown,
  unit: "원" | "일",
) {
  if (
    candidate == null ||
    baseline == null ||
    candidate === "" ||
    baseline === ""
  )
    return "기준 대비 비교 자료 없음";
  const value = Number(candidate),
    reference = Number(baseline);
  if (!Number.isFinite(value) || !Number.isFinite(reference))
    return "기준 대비 비교 자료 없음";
  const delta = value - reference;
  if (delta === 0) return "기준 견적과 같음";
  const amount = Math.abs(delta).toLocaleString("ko-KR", {
    maximumFractionDigits: 2,
  });
  return `기준보다 ${amount}${unit} ${unit === "원" ? (delta > 0 ? "높음" : "낮음") : delta > 0 ? "김" : "짧음"}`;
}
