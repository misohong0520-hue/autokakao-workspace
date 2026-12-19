"use client";
/** 관리 화면의 조립부. Zustand의 view로 패널을 바꾸고 React Query로 데이터를 읽는다.
 * 명령은 lib/api → Express로 보내며, 실제 전송 확인 흐름은 SendPanel에 분리돼 있다. */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { io } from "socket.io-client";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Database,
  FileImage,
  History,
  KeyRound,
  LoaderCircle,
  LogOut,
  MessageSquare,
  PanelTop,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Users,
  Waypoints,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  API_URL,
  hosted as cloud,
  api,
  execute,
  errorText,
  type Room,
  type Status,
  type Job,
  type ServerInventory,
  type ServerRoomStatus,
} from "@/lib/api";
import { useWorkspace, type View } from "@/hooks/use-workspace";
import SendPanel from "@/components/send-panel";
import OpenWindowsPanel from "@/components/open-windows";
import HotdealPanel from "@/components/brandconnect/hotdeal-panel";
import { MembershipProvider, MembershipTools, useMembership } from "@/components/membership";
import { MemberAccess, ConnectionBar } from "@/components/member-access";
import PcConnection from "@/components/pc-connection";
import { usePcStatus, useSampleWorkspace } from "@/hooks/use-pc";
import { Sparkles } from "lucide-react";

const navigation: { id: View; label: string; icon: typeof MessageSquare }[] = [
  { id: "rooms", label: "방 목록", icon: MessageSquare },
  { id: "read", label: "대화 조회", icon: PanelTop },
  { id: "grep", label: "본문 검색", icon: Search },
  { id: "undo", label: "삭제 기록", icon: History },
  { id: "send", label: "메시지 전송", icon: Send },
  { id: "sql", label: "DB 조회", icon: Database },
  { id: "names", label: "사용자 이름", icon: Users },
  { id: "windows", label: "열린 채팅창", icon: Waypoints },
  { id: "keys", label: "키 관리", icon: KeyRound },
  { id: "briefings", label: "카드뉴스", icon: FileImage },
  { id: "hotdeals", label: "브랜드커넥트 핫딜", icon: ShoppingBag },
  { id: "jobs", label: "실행 기록", icon: Activity },
];
const windowNavigation = navigation
  .filter((item) => ["rooms", "read", "send", "windows", "jobs"].includes(item.id))
  .map((item) => item.id === "send" ? { ...item, label: "메시지 작성" } : item);
const stateLabel: Record<string, string> = {
  queued: "대기",
  running: "실행 중",
  done: "완료",
  failed: "실패",
  ready: "생성 완료",
  preview: "미리보기",
  empty: "대화 없음",
  submitted: "전송 응답 확인",
  sent: "전송 확인",
  pending: "전송 대기",
  uncertain: "확인 필요",
};
const serverStatusLabel: Record<ServerRoomStatus, string> = {
  listed: "서버 목록 포함",
  "metadata-available": "서버 정보 확인",
  left: "나감 확인",
  unavailable: "조회 불가",
  unchecked: "미확인",
};
function Failure({ error }: { error: unknown }) {
  return error ? (
    <div
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm whitespace-pre-wrap text-red-800"
    >
      {errorText(error)}
    </div>
  ) : null;
}
function Busy() {
  return (
    <div
      role="status"
      className="flex items-center gap-2 py-7 text-sm text-muted-foreground"
    >
      <LoaderCircle className="size-4 animate-spin" />
      작업 중입니다…
    </div>
  );
}
function Json({ value }: { value: unknown }) {
  return value === undefined ? null : (
    <details className="rounded-lg border bg-white p-3 text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        JSON 보기
      </summary>
      <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-all">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed bg-white px-6 py-16 text-center text-sm leading-7 text-muted-foreground">
      {children}
    </div>
  );
}
// 조회도 POST /api/jobs를 거친다. 훅의 성공 결과는 접수 응답이 아닌 완료된 작업 결과다.
function useCommand<T = unknown>() {
  return useMutation({
    mutationFn: (request: Record<string, unknown>) => execute<T>(request),
  });
}
// 저장된 서버 조사 상태를 로컬 방 목록에 함께 표시한다. 이 호출 자체가 서버 재조사를 시작하지는 않는다.
function useRooms() {
  return useQuery({
    queryKey: ["rooms"],
    queryFn: async () => {
      const result = await execute<{
        source: string;
        count: number;
        rooms: Room[];
        serverInventory?: ServerInventory;
      }>({ command: "rooms" });
      if (result.source !== "decrypted-store")
        throw new Error(
          "전체 방 목록을 읽지 못했습니다. 카카오톡 실행·로그인과 키 상태를 확인하세요.",
        );
      return result;
    },
  });
}
function DataTable({ value }: { value: unknown }) {
  const rows = (
    Array.isArray(value)
      ? value
      : value && typeof value === "object"
        ? [value]
        : []
  ) as Record<string, unknown>[];
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (!rows.length) return <Empty>조회 결과가 없습니다.</Empty>;
  return (
    <div className="max-h-[580px] overflow-auto rounded-lg border bg-white">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c} className="whitespace-nowrap">
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              {columns.map((c) => (
                <TableCell
                  key={c}
                  className="max-w-md whitespace-pre-wrap break-words align-top"
                >
                  {r[c] != null
                    ? typeof r[c] === "object"
                      ? JSON.stringify(r[c])
                      : String(r[c])
                    : "—"}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
function RoomSelection() {
  const room = useWorkspace((s) => s.room),
    setView = useWorkspace((s) => s.setView);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white px-5 py-4">
      <div>
        <p className="text-xs text-muted-foreground">선택한 방</p>
        <p className="mt-1 font-medium">
          {room?.title ?? "대상 방을 선택하세요"}
        </p>
      </div>
      <Button variant="outline" onClick={() => setView("rooms")}>
        {room ? "방 변경" : "방 선택"}
      </Button>
    </div>
  );
}
function Rooms() {
  const hosted = useSampleWorkspace();
  const rooms = useRooms(),
    select = useWorkspace((s) => s.select);
  const [search, setSearch] = useState(""),
    [serverFilter, setServerFilter] = useState<ServerRoomStatus | "all">("all"),
    [page, setPage] = useState(0);
  const inventory = rooms.data?.serverInventory;
  const filtered = useMemo(
    () =>
      (rooms.data?.rooms ?? []).filter(
        (r) =>
          r.title?.toLowerCase().includes(search.toLowerCase()) &&
          (serverFilter === "all" ||
            (r.serverStatus ?? "unchecked") === serverFilter),
      ),
    [rooms.data, search, serverFilter],
  );
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / 40) - 1),
  );
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>{hosted ? "테스트 채팅 기록" : "로컬 채팅 기록"}</CardTitle>
            <CardDescription className="mt-2">
              {hosted ? "프로젝트 스터디 방의 대화 조회를 누른 뒤 본문 검색에서 ‘금요일’을 찾아보세요." : "PC에 저장된 방 기록입니다. 방을 선택하면 저장된 대화를 조회합니다."}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            disabled={rooms.isFetching}
            onClick={() => rooms.refetch()}
          >
            <RefreshCw
              className={cn("size-4", rooms.isFetching && "animate-spin")}
            />
            새로고침
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { label: "로컬 기록", value: rooms.data?.count },
              {
                label: inventory?.listComplete
                  ? "서버 목록"
                  : "서버 목록 · 조회 미완료",
                value: inventory?.serverCount,
              },
              {
                label: "서버 목록에 없는 로컬 기록",
                value: inventory?.localOnlyCount,
              },
            ].map(({ label, value }) => (
              <div
                key={label}
                className="rounded-lg border bg-muted/25 px-4 py-3"
              >
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {value == null ? "—" : `${value.toLocaleString()}개`}
                </p>
              </div>
            ))}
          </div>
          <div className="space-y-1 rounded-lg border bg-muted/20 px-4 py-3 text-xs leading-5 text-muted-foreground">
            {hosted ? <p>예시 방의 상태를 구분해 보세요. ‘나감 확인’ 상태의 방에는 전송할 수 없습니다.</p> : inventory?.state === "ready" ? (
              <>
                <p>
                  서버 확인{" "}
                  {new Date(inventory.observedAt!).toLocaleString("ko-KR", {
                    timeZone: "Asia/Seoul",
                    hour12: false,
                  })}{" "}
                  (한국 시간)
                  {inventory.probeComplete
                    ? " · 방별 정보 조회 완료"
                    : " · 방별 정보 조회 미완료"}
                </p>
                <p>
                  서버 목록에 없는 기록도 방별 정보 조회 결과로 구분합니다. 목록
                  포함이나 정보 조회 성공이 발송 성공을 뜻하지는 않습니다.
                </p>
                {inventory.serverOnlyCount != null &&
                  inventory.serverOnlyCount > 0 && (
                    <p>
                      서버 목록 중 로컬 기록에 없는 방{" "}
                      {inventory.serverOnlyCount.toLocaleString()}개는 아래 표에
                      포함되지 않습니다.
                    </p>
                  )}
                {inventory.snapshotLocalCount !== inventory.localCount && (
                  <p>
                    서버 확인 후 로컬 기록 수가 바뀌었습니다. 새로 발견된 방은
                    미확인으로 표시합니다.
                  </p>
                )}
              </>
            ) : (
              <p>
                {inventory?.state === "invalid"
                  ? "저장된 서버 조회 결과를 읽을 수 없습니다. 로컬 기록은 계속 조회할 수 있습니다."
                  : "서버 상태를 아직 조회하지 않았습니다. 아래 표는 로컬에 저장된 기록입니다."}
              </p>
            )}
            {!hosted && <p>
              서버 재조회: <code>npm run rooms:inspect</code>. 새로고침은 저장된
              결과를 다시 불러옵니다.
            </p>}
          </div>
          <div
            role="group"
            aria-label="서버 확인 상태 필터"
            className="flex flex-wrap gap-2"
          >
            {(
              ["all", ...Object.keys(serverStatusLabel)] as (
                ServerRoomStatus | "all"
              )[]
            ).map((status) => (
              <Button
                key={status}
                size="sm"
                variant={serverFilter === status ? "secondary" : "outline"}
                aria-pressed={serverFilter === status}
                onClick={() => {
                  setServerFilter(status);
                  setPage(0);
                }}
              >
                {status === "all"
                  ? "전체 로컬 기록"
                  : serverStatusLabel[status]}
                <span className="text-xs tabular-nums text-muted-foreground">
                  {(status === "all"
                    ? rooms.data?.count
                    : inventory?.counts[status]
                  )?.toLocaleString() ?? "—"}
                </span>
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="relative w-full max-w-md">
              <Search className="absolute top-3.5 left-3 size-4 text-muted-foreground" />
              <Input
                aria-label="방 이름 검색"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="방 이름으로 검색"
                className="pl-9"
              />
            </div>
            <span className="shrink-0 text-sm text-muted-foreground">
              {filtered.length.toLocaleString()}개
            </span>
          </div>
          <Failure error={rooms.error} />
          {rooms.isPending ? (
            <Busy />
          ) : (
            <div className="overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>채팅방</TableHead>
                    <TableHead className="w-20">참여자</TableHead>
                    <TableHead className="w-28">키 상태</TableHead>
                    <TableHead className="w-40">서버 확인 상태</TableHead>
                    <TableHead className="w-40">최근 활동</TableHead>
                    <TableHead className="w-24" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered
                    .slice(currentPage * 40, (currentPage + 1) * 40)
                    .map((r) => (
                      <TableRow key={r.chatId}>
                        <TableCell className="min-w-48 max-w-lg">
                          {hosted ? <button type="button" className="cursor-pointer py-1 text-left font-semibold underline-offset-4 hover:underline focus-visible:underline" onClick={()=>select(r)}>{r.title}<span className="ml-2 text-xs text-zinc-600 md:hidden">대화 보기 ›</span></button>
                            : <p className="font-medium">{r.title || "(알 수 없음)"}</p>}
                          <p className="mt-1 max-w-md truncate text-xs text-muted-foreground">
                            {r.lastMessage ?? "대화 미리보기 없음"}
                          </p>
                        </TableCell>
                        <TableCell>{r.members}</TableCell>
                        <TableCell>
                          <Badge
                            variant={r.keyCached ? "secondary" : "outline"}
                          >
                            {r.keyCached ? "캐시 있음" : "조회 시 확인"}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge
                            variant={
                              r.serverStatus === "listed"
                                ? "secondary"
                                : "outline"
                            }
                          >
                            {serverStatusLabel[r.serverStatus ?? "unchecked"]}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {r.lastUpdated ?? "—"}
                        </TableCell>
                        <TableCell>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => select(r)}
                          >
                            대화 조회
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
              {!filtered.length && (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  검색한 방이 없습니다.
                </p>
              )}
            </div>
          )}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {filtered.length ? currentPage * 40 + 1 : 0}–
              {Math.min((currentPage + 1) * 40, filtered.length)} /{" "}
              {filtered.length.toLocaleString()}
            </span>
            <div className="flex gap-2">
              <Button
                aria-label="이전 페이지"
                size="icon-sm"
                variant="outline"
                disabled={!currentPage}
                onClick={() => setPage(currentPage - 1)}
              >
                <ArrowLeft />
              </Button>
              <Button
                aria-label="다음 페이지"
                size="icon-sm"
                variant="outline"
                disabled={(currentPage + 1) * 40 >= filtered.length}
                onClick={() => setPage(currentPage + 1)}
              >
                <ArrowRight />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
type Conversation = {
  messages?: { time: string; author: string; text: string; type: number; photoId?: number }[];
  hits?: { room: string; time: string; author: string; text: string }[];
  deleted?: {
    time: string;
    author: string;
    recovered: string;
    original: { author: string; text: string } | null;
  }[];
};
function ConversationPanel({
  view,
}: {
  view: "read" | "grep" | "undo" | "sql";
}) {
  const hosted = useSampleWorkspace();
  const room = useWorkspace((s) => s.room),
    command = useCommand<Conversation | unknown[]>();
  const [count, setCount] = useState(50),
    [query, setQuery] = useState(
      view === "sql"
        ? "SELECT logId, type, sendAt, message FROM chatLogs ORDER BY logId DESC LIMIT 50"
        : "",
    ),
    [table, setTable] = useState("chatLogs");
  const submit = (verb: string = view) =>
    command.mutate({
      command: verb,
      room: room?.title,
      n: count,
      ...(verb === "cols" ? { table } : { query }),
    });
  useEffect(() => {
    if (view === "read" && room) submit();
  }, []);
  const result = command.data as Conversation | undefined;
  const messages = result?.messages ?? result?.hits;
  return (
    <div className="space-y-5">
      {view !== "grep" && <RoomSelection />}
      <Card>
        <CardHeader>
          <CardTitle>{navigation.find((n) => n.id === view)?.label}</CardTitle>
          <CardDescription>
            {hosted && view === "sql" ? "선택한 테스트 방의 chatLogs를 조회합니다. 열 이름, COUNT(*), WHERE, ORDER BY, LIMIT를 사용할 수 있습니다."
              : hosted && view==="read" ? "선택한 테스트 방에 저장된 대화입니다."
              : hosted && view==="undo" ? "테스트 데이터에 남아 있는 삭제 기록을 확인합니다."
              : view === "read"
              ? "카카오톡 로컬 저장소의 대화를 표시합니다."
              : view === "grep"
                ? "키가 준비된 방의 텍스트를 검색합니다."
                : view === "undo"
                  ? "로컬 저장소에 남아 있는 삭제 기록과 원문을 확인합니다."
                  : "선택한 방의 로컬 DB에 읽기 전용 SQL을 실행합니다."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {view === "sql" ? (
            <>
              <Textarea
                aria-label="조회 SQL"
                rows={4}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="font-mono text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <Input
                  aria-label="테이블 이름"
                  className="max-w-xs"
                  value={table}
                  onChange={(e) => setTable(e.target.value)}
                  placeholder="테이블 이름"
                />
                <Button
                  variant="outline"
                  disabled={!room || command.isPending}
                  onClick={() => submit("cols")}
                >
                  컬럼 조회
                </Button>
                <Button
                  variant="outline"
                  disabled={!room || command.isPending}
                  onClick={() =>
                    command.mutate({ command: "cols", room: room?.title })
                  }
                >
                  테이블 목록
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {view === "grep" && (
                <Input
                  aria-label="본문 검색어"
                  className="max-w-md"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="검색할 내용을 입력하세요"
                />
              )}
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                조회 건수
                <Input
                  aria-label="조회 건수"
                  type="number"
                  min={1}
                  className="w-24"
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                />
              </label>
            </div>
          )}
          <Button
            disabled={
              command.isPending ||
              (view !== "grep" && !room) ||
              (view === "grep" && !query)
            }
            onClick={() => submit()}
          >
            {command.isPending ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Search />
            )}
            조회
          </Button>
          <Failure error={command.error} />
          {command.isPending && <Busy />}
        </CardContent>
      </Card>
      {command.data !== undefined && (
        <>
          {view === "sql" ? (
            <DataTable value={command.data} />
          ) : messages ? (
            <div className="space-y-3">
              {!messages.length && <Empty>조회된 대화가 없습니다.</Empty>}
              {messages.map((m, i) => (
                <Card key={i} className="gap-3 py-4">
                  <CardContent>
                    <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        {m.author}
                      </span>
                      {"room" in m && (
                        <Badge variant="outline">{String(m.room)}</Badge>
                      )}
                      <time>{m.time}</time>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-sm leading-7">
                      {m.text}
                    </p>
                    {hosted && "photoId" in m && typeof m.photoId==="number" && <img alt="테스트 방에 보낸 이미지" src={API_URL+"/api/photos/"+m.photoId} className="mt-2 max-h-60 max-w-full rounded-lg" />}
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : result?.deleted ? (
            <div className="space-y-3">
              {!result.deleted.length && (
                <Empty>남아 있는 삭제 기록이 없습니다.</Empty>
              )}
              {result.deleted.map((m, i) => (
                <Card key={i}>
                  <CardContent>
                    <p className="mb-2 text-xs text-muted-foreground">
                      {m.time} · {m.original?.author ?? m.author}
                    </p>
                    <p className="whitespace-pre-wrap text-sm">
                      {m.original?.text ??
                        m.recovered ??
                        "원문이 남아 있지 않습니다."}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : null}
          <Json value={command.data} />
        </>
      )}
    </div>
  );
}
function DirectoryPanel({ view }: { view: "names" | "windows" }) {
  const hosted = useSampleWorkspace();
  const [search, setSearch] = useState("");
  const peek = useCommand<{ room: string; lines: string[] }>();
  const data = useQuery({
    queryKey: [view],
    queryFn: () => execute<unknown>({ command: view }),
  });
  const names =
    view === "names"
      ? Object.entries(data.data ?? {})
          .filter(([id, name]) => `${id} ${name}`.includes(search))
          .slice(0, 200)
          .map(([id, name]) => ({ 사용자ID: id, 이름: name }))
      : null;
  return (
    <Card>
      <CardHeader className="flex flex-row justify-between">
        <div>
          <CardTitle>
            {view === "names" ? "사용자 이름" : "열린 채팅창"}
          </CardTitle>
          <CardDescription className="mt-2">
            {view === "names"
              ? "알려진 사용자 이름을 검색합니다. 최대 200건씩 표시합니다."
              : hosted ? "테스트 창에서 최근 메시지와 ‘입력만 하기’ 결과를 확인합니다." : "현재 로그인된 데스크톱에서 열린 채팅창을 확인합니다."}
          </CardDescription>
        </div>
        <Button
          variant="outline"
          onClick={() => data.refetch()}
          disabled={data.isFetching}
        >
          <RefreshCw />
          새로고침
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {view === "names" && (
          <Input
            aria-label="사용자 검색"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="이름 또는 ID 검색"
          />
        )}
        <Failure error={data.error} />
        {data.isPending ? (
          <Busy />
        ) : (
          <DataTable
            value={
              names ??
              (data.data as { windows: unknown[] } | undefined)?.windows
            }
          />
        )}
        <Json value={view === "windows" ? data.data : undefined} />
        {view === "windows" && (
          <div className="space-y-4 border-t pt-4">
            <p className="text-sm text-muted-foreground">
              열린 창에서 보이는 텍스트를 확인합니다. 채팅 내용이 앱에서
              노출되지 않으면 대화 조회를 사용하세요.
            </p>
            <div className="flex flex-wrap gap-2">
              {(
                data.data as
                  | {
                      windows: {
                        title: string;
                        hwnd: number;
                        isMain: boolean;
                      }[];
                    }
                  | undefined
              )?.windows
                .filter((w) => !w.isMain)
                .map((w) => (
                  <Button
                    key={w.hwnd}
                    variant="outline"
                    disabled={peek.isPending}
                    onClick={() =>
                      peek.mutate({ command: "peek", room: w.title })
                    }
                  >
                    {w.title} · 화면 텍스트 보기
                  </Button>
                ))}
            </div>
            <Failure error={peek.error} />
            {peek.isPending && <Busy />}
            {peek.data && (
              <div className="rounded-lg border p-4 text-sm">
                <p className="mb-3 font-medium">{peek.data.room}</p>
                {peek.data.lines.length ? (
                  peek.data.lines.map((line, i) => (
                    <p key={i} className="whitespace-pre-wrap">
                      {line}
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground">
                    이 창에서 읽을 수 있는 화면 텍스트가 없습니다.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
function KeysPanel({ status }: { status?: Status }) {
  const hosted = useSampleWorkspace();
  const command = useCommand(),
    [deep, setDeep] = useState(false);
  const client = useQueryClient();
  return (
    <Card>
      <CardHeader>
        <CardTitle>키 추출과 캐시</CardTitle>
        <CardDescription>
          {hosted ? "가상 저장소의 준비 상태를 확인합니다. 실제 PC나 인증 키에는 접근하지 않습니다." : "카카오톡에 로드된 저장소의 키를 찾아 로컬 캐시에 저장합니다. 키 값은 웹에 표시하지 않습니다."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid max-w-lg grid-cols-2 gap-4">
          <div className="rounded-xl border p-5">
            <p className="text-xs text-muted-foreground">캐시된 저장소</p>
            <p className="mt-3 text-3xl font-semibold tabular-nums">
              {status?.cachedKeys ?? "—"}
            </p>
          </div>
          <div className="rounded-xl border p-5">
            <p className="text-xs text-muted-foreground">방 목록 조회</p>
            <p className="mt-4 text-lg font-medium">
              {status?.storeReadable ? "준비됨" : "키 확인 필요"}
            </p>
          </div>
        </div>
        <p className="max-w-xl text-sm leading-7 text-muted-foreground">
          {hosted ? "정밀 탐색을 선택하면 지난 학기 공지 방도 본문 검색에 포함됩니다." : "처음 읽는 방은 카카오톡에서 한 번 열어야 할 수 있습니다. 대화 조회 시 필요한 키를 자동으로 찾으므로, 전체 키 추출을 먼저 실행할 필요는 없습니다."}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={deep}
            onChange={(e) => setDeep(e.target.checked)}
          />
          정밀 탐색 사용 — 더 오래 걸릴 수 있습니다.
        </label>
        <Button
          disabled={command.isPending}
          onClick={() => command.mutate({ command: "keys", deep }, {onSuccess: () => {
            if(hosted) void client.invalidateQueries({queryKey:["status"]});
          }})}
        >
          <KeyRound />
          {hosted ? "테스트 저장소 확인" : "전체 키 추출"}
        </Button>
        <Failure error={command.error} />
        {hosted && command.isSuccess && <p role="status" className="text-sm text-emerald-800">테스트 저장소를 확인했습니다. 본문 검색에서 결과를 확인해 보세요.</p>}
        {command.isPending && <Busy />}
        <Json value={command.data} />
      </CardContent>
    </Card>
  );
}
interface Briefing {
  id: number;
  day: string;
  state: string;
  error: string | null;
  cards: { id: number; position: number; title: string; state: string }[];
}
function Briefings() {
  const hosted = useSampleWorkspace();
  const result = useQuery({
    queryKey: ["briefings"],
    queryFn: async () => (await api.get<Briefing[]>("/api/briefings")).data,
  });
  return (
    <div className="space-y-6">
      <Failure error={result.error} />
      {result.isPending ? (
        <Busy />
      ) : (
        result.data?.map((job) => (
          <Card key={job.id}>
            <CardHeader>
              <CardTitle>
                {job.day.slice(0, 10)} 브리핑{" "}
                <Badge variant="secondary">
                  {stateLabel[job.state] ?? job.state}
                </Badge>
              </CardTitle>
              <CardDescription>
                {job.cards.length}장 · {hosted ? "테스트 워크스페이스의 카드뉴스" : "DB에 저장된 카드뉴스"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Failure error={job.error} />
              {job.cards.length ? (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
                  {job.cards.map((card) => (
                    <a
                      key={card.id}
                      href={`${API_URL}/api/cards/${card.id}.png`}
                      target="_blank"
                      rel="noreferrer"
                      className="overflow-hidden rounded-xl border"
                    >
                      <img
                        alt={`${card.position}. ${card.title}`}
                        src={`${API_URL}/api/cards/${card.id}.png`}
                        className="aspect-[4/5] w-full object-cover"
                      />
                      <div className="space-y-2 p-3">
                        <p className="text-sm font-medium">{card.title}</p>
                        <Badge variant="outline">
                          {stateLabel[card.state] ?? card.state}
                        </Badge>
                      </div>
                    </a>
                  ))}
                </div>
              ) : (
                <Empty>저장된 카드가 없습니다.</Empty>
              )}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
function Jobs() {
  const result = useQuery({
    queryKey: ["jobs"],
    queryFn: async () => (await api.get<Job[]>("/api/jobs")).data,
    refetchInterval: 5000,
  });
  const [selected, setSelected] = useState<Job>();
  return (
    <div className="space-y-4">
      <Failure error={result.error} />
      <Card>
        <CardHeader>
          <CardTitle>실행 기록</CardTitle>
          <CardDescription>
            현재 서버에서 실행한 최근 작업입니다. 결과는 최대 30분간 보관됩니다.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>기능</TableHead>
                <TableHead>상태</TableHead>
                <TableHead>요청 시각</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.data?.map((job) => (
                <TableRow key={job.id}>
                  <TableCell>{job.command}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        job.state === "failed" ? "destructive" : "secondary"
                      }
                    >
                      {stateLabel[job.state]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {new Date(job.createdAt).toLocaleString("ko-KR")}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () =>
                        setSelected(
                          (await api.get<Job>(`/api/jobs/${job.id}`)).data,
                        )
                      }
                    >
                      결과
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {selected && (
        <>
          <Failure error={selected.error} />
          <Json value={selected.result} />
        </>
      )}
    </div>
  );
}
export default function Workspace() {
  return (
    <MembershipProvider>
      {cloud ? <MemberAccess><WorkspaceContent /></MemberAccess> : <WorkspaceContent />}
    </MembershipProvider>
  );
}

function WorkspaceContent() {
  const hosted = useSampleWorkspace();
  const pc = usePcStatus();
  const { account, openFeedback, logout, loggingOut, logoutFailed } = useMembership();
  const { view: requested, room, setView } = useWorkspace();
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ["status", pc.data?.selected ?? null],
    enabled: !cloud || !!pc.data?.device?.online,
    queryFn: () => execute<Status>({ command: "ping" }),
    refetchInterval: 30000,
  });
  const waitingForPc = cloud && !hosted && !!pc.data?.device?.online && !status.data;
  const openWindows = !hosted && status.data?.source === "open-windows";
  const menu = waitingForPc ? [] : openWindows ? windowNavigation : navigation;
  const view = menu.some((item) => item.id === requested) ? requested : "rooms";
  const heading = menu.find((item) => item.id === view)?.label ?? "PC 연결 확인";
  useEffect(() => {
    if (cloud) return;
    const socket = io(API_URL);
    socket.on("job", (job: Job) => {
      client.invalidateQueries({ queryKey: ["jobs"] });
      if (job.command === "keys" && job.state === "done") {
        client.invalidateQueries({ queryKey: ["status"] });
        client.invalidateQueries({ queryKey: ["rooms"] });
      }
    });
    return () => {
      socket.disconnect();
    };
  }, [client]);
  return (
    <div className="relative min-h-screen md:grid md:grid-cols-[216px_1fr]">
      <aside className="min-w-0 border-r bg-white md:sticky md:top-0 md:h-screen md:overflow-y-auto">
        <div className="flex h-20 items-center gap-3 border-b px-5">
          <div className="flex size-9 items-center justify-center rounded-xl bg-yellow-300">
            <MessageSquare className="size-5" />
          </div>
          <div>
            <p className="text-sm font-semibold">카카오톡</p>
            <p className="text-xs text-muted-foreground">워크스페이스</p>
          </div>
        </div>
        <nav
          aria-label="주요 메뉴"
          className="flex gap-1 overflow-x-auto p-3 md:flex-col"
        >
          {menu.map((item) => (
            <Button
              key={item.id}
              variant={view === item.id ? "secondary" : "ghost"}
              className="justify-start gap-3 px-3 md:w-full"
              onClick={() => setView(item.id)}
            >
              <item.icon className="size-4" />
              {item.label}
            </Button>
          ))}
        </nav>
        <div className="hidden px-5 pt-7 text-xs leading-6 text-muted-foreground md:block">
          {hosted ? "AWS · 서비스 워크스페이스" : "내 Windows PC"}
          <br />
          <span className="font-medium text-foreground">{openWindows ? "열린 창 공유" : "Node.js 엔진 연결"}</span>
        </div>
      </aside>
      <main className="min-w-0">
        <header
          className={cn(
            "flex min-h-20 flex-wrap items-center justify-between gap-3 border-b bg-white px-5 py-4 lg:px-9",
            account && "md:pr-36 lg:pr-40",
          )}
        >
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">워크스페이스</span>
            <span className="text-muted-foreground">/</span>
            <span className="font-medium">
              {heading}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="bg-yellow-300 text-zinc-950 hover:bg-yellow-400"
              disabled={waitingForPc}
              onClick={() => {
                setView("send");
                requestAnimationFrame(() => document.getElementById("workspace-draft")?.focus());
              }}
            >
              <Sparkles aria-hidden /> AI 문장 도우미
            </Button>
            {cloud && <Button variant="outline" onClick={openFeedback}><MessageSquare/>피드백</Button>}
            <MembershipTools />
            <Badge variant="outline" className="gap-2">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  status.data?.loggedIn ? "bg-emerald-500" : "bg-zinc-400",
                )}
              />
              {status.isPending
                ? "연결 확인 중"
                : status.data?.loggedIn
                  ? hosted ? "테스트 방 연결됨" : openWindows ? "열린 창 연결됨" : "카카오톡 로그인됨"
                  : hosted ? "연결 확인" : "PC 카카오톡 연결 확인"}
            </Badge>
            <Button
              aria-label="연결 상태 새로고침"
              size="icon-sm"
              variant="ghost"
              disabled={status.isFetching}
              onClick={() => status.refetch()}
            >
              <RefreshCw
                className={cn("size-4", status.isFetching && "animate-spin")}
              />
            </Button>
          </div>
          {account && (
            <Button
              type="button"
              variant="outline"
              className="absolute top-5 right-5 h-10 min-w-26 bg-white md:top-6 md:h-8 lg:right-9"
              disabled={loggingOut}
              onClick={logout}
            >
              {loggingOut ? (
                "로그아웃 중…"
              ) : (
                <>
                  <LogOut aria-hidden /> 로그아웃
                </>
              )}
            </Button>
          )}
        </header>
        {account && logoutFailed && (
          <p role="alert" className="px-5 pt-3 text-right text-sm text-red-700 lg:px-9">
            로그아웃하지 못했습니다. 다시 시도해 주세요.
          </p>
        )}
        <div className="mx-auto max-w-[1450px] space-y-6 px-5 py-7 lg:px-9">
          {cloud && !pc.data?.device && <PcConnection/>}
          {cloud && pc.data?.device?.online && !waitingForPc && <ConnectionBar openWindows={openWindows} />}
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {heading}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {waitingForPc ? "PC 연결 프로그램이 켜져 있는지 확인하세요."
                : openWindows ? "Windows에서 선택한 창만 공유됩니다."
                : view === "rooms"
                ? "카카오톡 대화를 살펴보고 필요한 작업을 시작하세요."
                : room
                  ? room.title
                  : hosted ? "내 계정의 테스트 기록을 관리합니다." : "내 PC에 연결된 카카오톡을 관리합니다."}
            </p>
          </div>
          <Failure error={status.error} />
          {waitingForPc ? (
            status.isPending ? <Busy /> : <Button variant="outline" onClick={() => status.refetch()}>다시 확인</Button>
          ) : openWindows ? (
            view === "jobs" ? <Jobs /> : <OpenWindowsPanel
              key={pc.data?.selected}
              view={view === "read" || view === "windows" || view === "send" ? view : "rooms"}
            />
          ) : view === "rooms" ? (
            cloud&&!pc.data?.device?.online?<Empty>PC가 연결되면 방 목록을 조회할 수 있습니다.</Empty>:<Rooms />
          ) : ["read", "grep", "undo", "sql"].includes(view) ? (
            <ConversationPanel
              key={view + room?.chatId}
              view={view as "read" | "grep" | "undo" | "sql"}
            />
          ) : view === "send" ? (
            <SendPanel />
          ) : view === "names" || view === "windows" ? (
            <DirectoryPanel key={view} view={view} />
          ) : view === "keys" ? (
            <KeysPanel status={status.data} />
          ) : view === "hotdeals" ? (
            <HotdealPanel />
          ) : view === "briefings" ? (
            <Briefings />
          ) : (
            <Jobs />
          )}
        </div>
      </main>
    </div>
  );
}
