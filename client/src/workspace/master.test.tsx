// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { WorkStandards } from "../pages/master";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("approving and revising a work standard preserves the approved steps", async () => {
  const draft = {
    id: 1,
    version: 1,
    revision: 1,
    code: "S-WELD",
    process_code: "WELD",
    product_code: "P01",
    effective_on: "2026-12-05",
    status: "draft",
    active: true,
    ordered_steps: [{ instruction: "맞춤", condition: null, check_item: null }],
    document_version_id: null,
    document: null,
    is_current: true,
  };
  let rows = [draft];
  const fakeFetch = vi.fn(async (path: string, init: RequestInit) => {
    if (path.endsWith("/approve")) {
      expect(JSON.parse(String(init.body))).toEqual({ version: 1 });
      rows = [{ ...draft, version: 2, status: "approved" }];
    } else if (init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      expect(body.version).toBe(2);
      rows = [
        {
          ...rows[0],
          ...body,
          id: 2,
          revision: 2,
          version: 3,
          status: "draft",
        },
        { ...rows[0], is_current: false },
      ];
    }
    return {
      ok: true,
      json: async () =>
        init.method === "GET"
          ? { items: rows, total: rows.length, page: 1, page_size: 25 }
          : rows[0],
    };
  });
  vi.stubGlobal("fetch", fakeFetch);
  render(
    <MemoryRouter>
      <WorkStandards admin />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "승인" }));
  await user.click(await screen.findByRole("button", { name: "개정" }));
  const instruction = screen.getByRole("textbox", { name: "작업 1" });
  await user.clear(instruction);
  await user.type(instruction, "개선된 맞춤");
  await user.click(screen.getByRole("button", { name: "초안 저장" }));

  const oldRevision = await screen.findByRole("article", {
    name: "S-WELD 개정 1",
  });
  const newRevision = screen.getByRole("article", { name: "S-WELD 개정 2" });
  expect(within(oldRevision).getByText("맞춤")).toBeTruthy();
  expect(within(oldRevision).getByText("승인됨")).toBeTruthy();
  expect(within(newRevision).getByText("개선된 맞춤")).toBeTruthy();
  expect(within(newRevision).getByText("초안")).toBeTruthy();
});

test("discarding the latest draft leaves the applied revision available for retirement", async () => {
  const common = {
    code: "S-RETIRE",
    process_code: "WELD",
    product_code: "P01",
    effective_on: "2020-01-01",
    active: true,
    ordered_steps: [{ instruction: "용접", condition: null, check_item: null }],
    document_version_id: null,
    document: null,
  };
  let rows = [
    {
      ...common,
      id: 2,
      version: 3,
      revision: 2,
      status: "draft",
      is_current: true,
      can_retire: false,
    },
    {
      ...common,
      id: 1,
      version: 2,
      revision: 1,
      status: "approved",
      is_current: false,
      can_retire: true,
    },
  ];
  const fakeFetch = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "POST") {
      const row = rows.find((item) => path.endsWith(`/${item.id}/deactivate`))!;
      expect(JSON.parse(String(init.body))).toEqual({ version: row.version });
      rows = rows.map((item) =>
        item.id === row.id
          ? { ...item, active: false, can_retire: false }
          : item,
      );
    }
    return {
      ok: true,
      json: async () => ({
        items: rows,
        total: rows.length,
        page: 1,
        page_size: 25,
      }),
    };
  });
  vi.stubGlobal("fetch", fakeFetch);
  render(
    <MemoryRouter>
      <WorkStandards admin />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  const draft = await screen.findByRole("article", { name: "S-RETIRE 개정 2" });
  await user.click(within(draft).getByRole("button", { name: "초안 폐기" }));
  expect(await screen.findByText("초안을 폐기했습니다.")).toBeTruthy();
  const applied = await screen.findByRole("article", {
    name: "S-RETIRE 개정 1",
  });
  expect(within(applied).getByText("활성")).toBeTruthy();
  await user.click(
    within(applied).getByRole("button", { name: "승인 개정 비활성화" }),
  );
  expect(await screen.findByText("승인 개정을 비활성화했습니다.")).toBeTruthy();
  const retired = await screen.findByRole("article", {
    name: "S-RETIRE 개정 1",
  });
  expect(within(retired).getByText("비활성")).toBeTruthy();
});

test("quality range checks include boundaries and never create inspection records", async () => {
 const {QualityStandards}=await import('../pages/master');
 const fakeFetch=vi.fn(async()=>({ok:true,json:async()=>({items:[{id:7,version:1,revision:1,code:'Q-TORQUE',name:'체결 토크',product_code:'P01',lower:10,upper:20,unit:'N·m',judgment_type:'numeric',valid_from:'2026-01-01',valid_to:null,is_current:true,active:true,approved_by:'admin'}],total:1,page:1,page_size:25})}));
 vi.stubGlobal('fetch',fakeFetch);
 render(<MemoryRouter><QualityStandards admin /></MemoryRouter>);
 const user=userEvent.setup();
 await user.click(await screen.findByText('측정값으로 범위 확인'));
 const input=screen.getByLabelText('측정값 · Q-TORQUE 개정 1');
 await user.type(input,'20');
 expect(screen.getByRole('status').textContent).toContain('설정 범위 안');
 await user.clear(input);await user.type(input,'21');
 expect(screen.getByRole('status').textContent).toContain('설정 범위 밖');
 expect(fakeFetch.mock.calls).toHaveLength(1);
 await user.click(screen.getByRole('button',{name:'오늘 적용 기준'}));
 await screen.findByText(/에 적용되는 개정을 조회합니다/);
 expect(fakeFetch.mock.calls.length).toBeGreaterThan(1);
});

test("quality revision validates bounds and retains the observed version", async () => {
 const {QualityStandards}=await import('../pages/master');
 const row={id:7,version:4,revision:2,code:'Q-TORQUE',name:'체결 토크',product_code:'P01',lower:10,upper:20,unit:'N·m',judgment_type:'numeric',valid_from:'2026-01-01',valid_to:null,is_current:true,active:true,approved_by:'admin'};
 const calls: {path:string;init:RequestInit}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(path:string,init:RequestInit)=>{calls.push({path,init});return {ok:true,json:async()=>({items:[row],total:1,page:1,page_size:25})};}));
 render(<MemoryRouter><QualityStandards admin /></MemoryRouter>);
 const user=userEvent.setup();
 await user.click(await screen.findByRole('button',{name:'개정'}));
 expect(screen.getByText('개정 2 → 개정 3')).toBeTruthy();
 const lower=screen.getByLabelText('하한');await user.clear(lower);await user.type(lower,'30');
 await user.click(screen.getByRole('button',{name:'저장·적용'}));
 expect(screen.getByRole('alert').textContent).toContain('하한은 상한보다 클 수 없습니다');
 expect(calls.some(c=>c.init.method==='PUT')).toBe(false);
 await user.clear(lower);await user.type(lower,'12');await user.click(screen.getByRole('button',{name:'저장·적용'}));
 await screen.findByText('품질기준을 저장했습니다.');
 const request=calls.find(c=>c.init.method==='PUT')!;
 expect(request.path).toContain('/master/quality/7');
 expect(JSON.parse(String(request.init.body))).toMatchObject({version:4,code:'Q-TORQUE',lower:12,upper:20});
});

test("work standard reading checks stay local and draft shortcut clears the applied date", async () => {
 const row={id:4,version:2,revision:1,code:'S-READ',process_code:'조립',product_code:'P01',ordered_steps:[{instruction:'지그 고정',condition:'수평 확인',check_item:'흔들림 없음'},{instruction:'체결',condition:null,check_item:'체결 누락 없음'}],document_version_id:null,document:null,status:'approved',effective_on:'2026-01-01',active:true,is_current:true,can_retire:true,approved_by:'admin'};
 const calls:{path:string;init:RequestInit}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(path:string,init:RequestInit)=>{calls.push({path,init});return {ok:true,json:async()=>({items:[row],total:1,page:1,page_size:25})};}));
 render(<MemoryRouter initialEntries={['/?applied_on=2026-12-10']}><WorkStandards admin={false}/></MemoryRouter>);
 const user=userEvent.setup();
 await user.click(await screen.findByRole('button',{name:'순서 확인 모드'}));
 await user.click(screen.getByRole('checkbox',{name:'S-READ 단계 1 확인'}));
 expect(screen.getByRole('status').textContent).toContain('확인한 단계 1 / 2');
 expect(calls.every(c=>c.init.method==='GET')).toBe(true);
 await user.click(screen.getByRole('button',{name:'확인 초기화'}));
 expect(screen.getByRole('status').textContent).toContain('확인한 단계 0 / 2');
 await user.click(screen.getByRole('button',{name:'작성 중 초안'}));
 await screen.findByText('작성·검토 중인 초안입니다. 현장 적용 전 승인이 필요합니다.');
 const last=new URL(calls[calls.length-1].path,'http://test');
 expect(last.searchParams.get('status')).toBe('draft');
 expect(last.searchParams.has('applied_on')).toBe(false);
 expect(screen.queryByRole('button',{name:'개정'})).toBeNull();
});

test("code categories prefill registration and named search reaches the server", async () => {
 const {MasterCodes}=await import('../pages/master');
 const calls:{path:string;init:RequestInit}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(path:string,init:RequestInit)=>{calls.push({path,init});return {ok:true,json:async()=>({items:[],total:0,page:1,page_size:25})};}));
 render(<MemoryRouter><MasterCodes admin /></MemoryRouter>);
 const user=userEvent.setup();
 await user.click(screen.getByRole('button',{name:/설비 코드/}));
 await user.type(screen.getByLabelText('코드·명칭·규격 검색'),'EQ');
 await user.click(screen.getByRole('button',{name:'등록'}));
 const form=screen.getByRole('form',{name:'코드 등록'});
 expect((within(form).getByLabelText('코드 종류') as HTMLSelectElement).value).toBe('equipment');
 await user.type(within(form).getByLabelText('코드'),'EQ-100');
 await user.type(within(form).getByLabelText('명칭'),'조립 1호');
 await user.selectOptions(within(form).getByLabelText('활성 여부'),'false');
 expect(within(form).getByText(/저장하면 신규 업무의 활성 코드 선택 목록에서 제외/)).toBeTruthy();
 await user.click(within(form).getByRole('button',{name:'저장'}));
 await screen.findByText('코드를 저장했습니다.');
 const created=calls.find(c=>c.init.method==='POST')!;
 expect(JSON.parse(String(created.init.body))).toMatchObject({group:'equipment',code:'EQ-100',label:'조립 1호',active:false});
 expect(calls.some(c=>new URL(c.path,'http://test').searchParams.get('name')==='EQ')).toBe(true);
});
