export type Row = Record<string, any>;
let token = sessionStorage.getItem("acos.session") || "";
export const hasToken = () => Boolean(token);
export function setToken(value: string) {
  token = value;
  value
    ? sessionStorage.setItem("acos.session", value)
    : sessionStorage.removeItem("acos.session");
}
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request<T = any>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined && !multipart
        ? { "Content-Type": "application/json" }
        : {}),
    },
    ...(body !== undefined
      ? { body: multipart ? body : JSON.stringify(body) }
      : {}),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    if (response.status === 401 && path != "/auth/login") {
      setToken("");
      window.dispatchEvent(new Event("acos:expired"));
    }
    throw new ApiRequestError(
      response.status,
      data?.error?.message ||
        (Array.isArray(data?.detail)
          ? data.detail
              .map((x: Row) => `${x.loc.slice(1).join(".")}: ${x.msg}`)
              .join(" / ")
          : "요청을 처리하지 못했습니다."),
    );
  }
  return response.json();
}
export async function downloadQuote(id: string) {
  const r = await fetch(`/api/quotes/${id}/export`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) {
    const d = await r.json();
    throw new Error(d.error?.message || "다운로드 실패");
  }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `ACOS-견적-${id}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const money = (n: unknown) =>
  n == null ? "미확인" : `${Number(n).toLocaleString("ko-KR")}원`;
export const day = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const can = (user: Row, area: string) =>
  user.role === "admin" ||
  (
    {
      projects: ["manager"],
      quotes: ["manager", "estimator"],
      purchase: ["manager", "buyer"],
      fat: ["manager", "quality"],
      approve: ["manager"],
    }[area] || []
  ).includes(user.role);

export async function uploadDocument(projectId: string, data: FormData) {
  const r = await fetch(`/api/library/projects/${projectId}/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: data,
  });
  const body = await r.json();
  if (!r.ok) {
    if (r.status === 401) {
      setToken("");
      window.dispatchEvent(new Event("acos:expired"));
    }
    throw new Error(
      body.error?.message ||
        (Array.isArray(body.detail)
          ? body.detail.map((x: Row) => x.msg).join(" / ")
          : "업로드 실패"),
    );
  }
  return body;
}
export async function documentBlob(versionId: number, approvedOnly = false) {
  const r = await fetch(
    `/api/library/versions/${versionId}/original?approved_only=${approvedOnly}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!r.ok) {
    const body = await r.json();
    if (r.status === 401) {
      setToken("");
      window.dispatchEvent(new Event("acos:expired"));
    }
    throw new Error(body.error?.message || "원본을 읽을 수 없습니다.");
  }
  return r.blob();
}

export async function uploadBatchItem(
  batchId: number,
  itemId: number,
  file: File,
) {
  const body = new FormData();
  body.set("file", file);
  const response = await fetch(
    `/api/library/batches/${batchId}/items/${itemId}/file`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    },
  );
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) {
      setToken("");
      window.dispatchEvent(new Event("acos:expired"));
    }
    throw new Error(data.error?.message || "파일 수집에 실패했습니다.");
  }
  return data;
}

export async function downloadData(
  area: string,
  format: string,
  body: unknown,
) {
  const response = await fetch("/api/workspace/data/exports", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401) {
      setToken("");
      window.dispatchEvent(new Event("acos:expired"));
    }
    const data = await response.json();
    throw new Error(data.error?.message || "출력 조건을 확인하세요.");
  }
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `acos-${area}.${format}`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
