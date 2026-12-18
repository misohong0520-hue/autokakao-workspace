"use client";

/** 작성 → 대상/내용 확인 → 한 번 실행 → 저장 결과 조회 순서의 전송 화면.
 * 기본은 창 없는 전송이고 열린 창 전송은 사용자가 선택하는 별도 경로다. */
import { useRef, useState } from "react";
import { useSampleWorkspace } from "@/hooks/use-pc";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Send } from "lucide-react";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  api,
  mentor,
  type Room,
  execute,
  errorText,
  connectProtocolAccount,
  protocolReceipt,
  type ProtocolReceipt,
  type ProtocolSession,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DraftAssistant } from "@/components/draft-assistant";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";

type Transport = "protocol" | "window";
type SendResult =
  | ProtocolReceipt
  | string
  | { ok: boolean; staged?: boolean; sent?: boolean; room?: string };
type Request = Record<string, unknown> & {
  transport: Transport;
  user?: string;
  requestId?: string;
  text: string;
  dryRun: boolean;
};
const receiptLabels: Record<ProtocolReceipt["status"], string> = {
  "dry-run": "대상과 인증을 확인했습니다. 메시지는 보내지 않았습니다.",
  prepared: "전송 준비 기록이 있습니다. 실제 발송 결과는 아직 없습니다.",
  sent: "서버에 저장된 메시지의 방 ID·본문·발신자가 일치합니다.",
  submitted:
    "서버 전송 응답을 받았습니다. 저장된 메시지 대조는 완료하지 못했습니다.",
  uncertain:
    "전송 여부를 확정할 수 없습니다. 카카오톡에서 확인한 뒤 다음 요청을 진행하세요.",
  rejected: "서버가 전송을 거절했습니다. 아래 응답 코드를 확인하세요.",
};

export default function SendPanel() {
  const mentor = useSampleWorkspace();
  const room = useWorkspace((s) => s.room),
    setView = useWorkspace((s) => s.setView);
  const client = useQueryClient();
  const [transport, setTransport] = useState<Transport>("protocol");
  const [text, setText] = useState(""),
    [image, setImage] = useState<string>();
  const [me, setMe] = useState(false),
    [foreground, setForeground] = useState(false);
  const choices=useQuery({
    queryKey:["rooms"],
    enabled:mentor,
    queryFn:()=>execute<{rooms:Room[]}>({command:"rooms"}),
  });
  const [review, setReview] = useState<{
    request: Request;
    title: string;
  } | null>(null);
  const [submitted, setSubmitted] = useState<Request | null>(null);
  const [lookupResult, setLookupResult] = useState<ProtocolReceipt>();
  // 연속 클릭은 ref로 즉시 차단하고 submitted에는 실제 요청 스냅샷과 UUID를 보관한다.
  const inFlight = useRef(false);
  const session = useQuery({
    queryKey: ["protocol-session", room?.accountId],
    queryFn: async () =>
      (
        await api.get<ProtocolSession>("/api/protocol/session", {
          params: { user: room?.accountId },
        })
      ).data,
    retry: false,
  });
  const command = useMutation({
    mutationFn: (request: Request) => execute<SendResult>(request),
    retry: false,
  });
  const login = useMutation({
    mutationFn: () =>
      connectProtocolAccount(room?.accountId ?? session.data!.accountId),
    retry: false,
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["protocol-session"] }),
  });
  const lookup = useMutation({
    mutationFn: () => protocolReceipt(submitted!.user!, submitted!.requestId!),
    retry: false,
    onSuccess: (result) => setLookupResult(result),
  });
  const busy = command.isPending || login.isPending || lookup.isPending;
  const accountId = room?.accountId ?? session.data?.accountId;
  const canSend =
    !busy &&
    !submitted &&
    Boolean((room || me) && (text.trim() || image)) &&
    (!mentor || me || room?.serverStatus!=="left") &&
    (transport === "window" ||
      Boolean(
        accountId &&
        (mentor ? session.data?.workspaceReady : session.data?.encryptedSessionSaved && session.data.platform === "win32") &&
        Boolean(text.trim()) !== Boolean(image) &&
        text.length <= 10000,
      ));
  const currentResult = lookupResult ?? command.data;
  const receipt =
    currentResult &&
    typeof currentResult === "object" &&
    "transport" in currentResult &&
    currentResult.transport === "protocol"
      ? currentResult
      : undefined;
  // 확인 화면을 만들 때 UUID를 발급한다. 결과 확인/재연결에서는 이미 저장한 요청을 사용한다.
  function request(dryRun: boolean, stage = false): Request {
    return transport === "protocol"
      ? {
          command: "send",
          transport,
          user: accountId,
          chatId: me ? undefined : room?.chatId,
          me,
          text,
          image,
          dryRun,
          ...(!dryRun ? { requestId: crypto.randomUUID() } : {}),
        }
      : {
          command: "send",
          transport,
          user: room?.accountId,
          room: room?.title,
          text,
          image,
          me,
          foreground,
          keep: true,
          dryRun,
          stage,
        };
  }
  // 확인한 요청 객체를 그대로 보내 이후 입력 변경이 승인한 내용에 섞이지 않게 한다.
  async function run(body: Request, actual: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    if (actual) setSubmitted(body);
    setReview(null);
    setLookupResult(undefined);
    lookup.reset();
    try {
      await command.mutateAsync(body);
      if(mentor) await client.invalidateQueries({queryKey:["rooms"]});
    } catch {
      /* The error is shown below; retain the same request ID for recovery. */
    } finally {
      inFlight.current = false;
    }
  }
  const error =
    command.error ??
    login.error ??
    lookup.error ??
    (transport === "protocol" ? session.error : null);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white px-5 py-4">
        <div>
          <p className="text-xs text-muted-foreground">선택한 방</p>
          <p className="mt-1 font-medium">
            {mentor && me ? "나와의 채팅" : room?.title ?? "대상 방을 선택하세요"}
          </p>
        </div>
        {mentor ? <div className="space-y-1"><select aria-label="전송할 테스트 방" value={me ? "102" : room?.chatId??""}
          disabled={busy||!!submitted||me||choices.isPending}
          className="min-h-10 max-w-full rounded-lg border bg-white px-3 text-sm"
          onChange={(e)=>{
            const next=choices.data?.rooms.find(r=>r.chatId===e.target.value);
            if(next){useWorkspace.setState({room:next});setReview(null);command.reset();}
          }}>
          <option disabled value="">테스트 방 선택</option>
          {choices.data?.rooms.map(r=><option key={r.chatId} value={r.chatId} disabled={r.serverStatus==="left"}>{r.title}{r.serverStatus==="left"?" (나간 방)":""}</option>)}
        </select>{choices.isError&&<p role="alert">방 목록을 불러오지 못했습니다. <button onClick={()=>void choices.refetch()}>다시 시도</button></p>}</div> : <Button
          variant="outline"
          disabled={busy}
          onClick={() => setView("rooms")}
        >
          {room ? "방 변경" : "방 선택"}
        </Button>}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>메시지 전송</CardTitle>
          <CardDescription>
            {mentor ? "선택한 테스트 방에만 저장합니다. 열린 채팅창에서 ‘입력만 하기’를 선택하면 전송 전 초안도 확인할 수 있습니다." : transport === "protocol"
              ? "채팅창을 열지 않고 선택한 방 ID로 텍스트 또는 이미지를 전송합니다."
              : "대상 채팅창이 별도 창으로 열려 있어야 합니다. 이미지는 전송 시 창이 앞으로 옵니다."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset
            disabled={busy || Boolean(submitted)}
            className="flex flex-wrap gap-4"
          >
            <legend className="mb-2 text-sm font-medium">전송 방식</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="transport"
                checked={transport === "protocol"}
                onChange={() => {
                  setTransport("protocol");
                  setReview(null);
                  command.reset();
                }}
              />
              창 없이 전송 · 텍스트·이미지
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="transport"
                checked={transport === "window"}
                onChange={() => {
                  setTransport("window");
                  setReview(null);
                  command.reset();
                }}
              />
              열린 채팅창 · 텍스트·이미지
            </label>
          </fieldset>
          {transport === "protocol" && (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="outline">
                  {session.isPending
                    ? "인증 저장 상태 확인 중"
                    : mentor ? "내 테스트 방 연결" : session.data?.encryptedSessionSaved
                      ? "인증 토큰 저장됨"
                      : "계정 연결 필요"}
                </Badge>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="서버 인증 상태 새로고침"
                    disabled={busy || session.isFetching}
                    onClick={() => session.refetch()}
                  >
                    <RefreshCw className="size-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      busy ||
                      !accountId ||
                      Boolean(submitted) ||
                      (!mentor && session.data?.platform !== "win32")
                    }
                    onClick={() => login.mutate()}
                  >
                    {login.isPending
                      ? "연결 중…"
                      : mentor ? "테스트 방 다시 연결" : session.data?.encryptedSessionSaved
                        ? "계정 다시 연결"
                        : "계정 연결"}
                  </Button>
                </div>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                {mentor ? "미발송 테스트로 대상을 확인한 다음 테스트 방에 저장해 보세요. 전송 결과는 대화 조회에서 확인할 수 있습니다." : "계정 연결은 Windows 입력 창에서 진행합니다. 비밀번호는 저장하지 않고 로그인 토큰만 암호화해 재사용합니다. 미발송 테스트에서 서버 인증과 대상 방을 확인할 수 있습니다."}
              </p>
              {!mentor && session.data?.platform !== undefined &&
                session.data.platform !== "win32" && (
                  <p role="alert" className="text-sm text-red-700">
                    백엔드를 Windows PowerShell에서 실행하세요.
                  </p>
                )}
              {login.isSuccess && (
                <p role="status" className="text-sm">
                  서버 계정 연결을 확인했습니다.
                </p>
              )}
            </div>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={busy || Boolean(submitted)}
              checked={me}
              onChange={(e) => {
                setMe(e.target.checked);
                setReview(null);
                command.reset();
              }}
            />
            나와의 채팅으로 전송
          </label>
          {transport === "protocol" && (
            <p className="text-xs text-muted-foreground">
              {me
                ? "대상: 선택한 계정의 나와의 채팅"
                : room
                  ? `방 ID: ${room.chatId}`
                  : "방 목록에서 대상을 선택하세요."}
            </p>
          )}
          <Textarea
            id="workspace-draft"
            aria-label="전송할 메시지"
            rows={7}
            value={text}
            disabled={busy || Boolean(submitted)}
            maxLength={mentor || transport === "protocol" ? 10000 : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setReview(null);
              command.reset();
            }}
            placeholder="전송할 메시지를 입력하세요. 여러 줄 입력이 가능합니다."
          />
          <DraftAssistant
            text={text}
            disabled={busy || Boolean(submitted) || Boolean(image)}
            apply={(value) => {
              setText(value);
              setReview(null);
              command.reset();
            }}
          />
          <>
            <div className="rounded-lg border p-4">
              <label className="block text-sm font-medium">
                첨부 이미지
                <input
                  aria-label="첨부 이미지"
                  className="mt-3 block w-full text-sm text-muted-foreground"
                  type="file"
                  accept="image/png,image/jpeg"
                  disabled={busy || Boolean(submitted)}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    setReview(null);
                    command.reset();
                    if (!file) {
                      setImage(undefined);
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setImage(String(reader.result));
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
              {image && (
                <div className="mt-4 flex items-start gap-3">
                  <img
                    src={image}
                    alt="전송할 이미지 미리보기"
                    className="max-h-44 max-w-64 rounded-md border object-contain"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || Boolean(submitted)}
                    onClick={() => {
                      setImage(undefined);
                      setReview(null);
                    }}
                  >
                    첨부 제거
                  </Button>
                </div>
              )}
            </div>
            {transport === "window" && !mentor && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={foreground}
                  disabled={busy || Boolean(submitted)}
                  onChange={(e) => {
                    setForeground(e.target.checked);
                    setReview(null);
                  }}
                />
                텍스트도 채팅창을 앞으로 가져와 전송
              </label>
            )}
          </>
          {transport === "protocol" && (
            <p
              role={text.trim() && image ? "alert" : undefined}
              className="text-xs text-muted-foreground"
            >
              텍스트와 이미지는 각각 전송하세요. 이미지는 PNG·JPEG, {mentor ? "2MB" : "16MB"} 이하
              1장을 지원합니다.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!canSend}
              onClick={() => void run(request(true), false)}
            >
              미발송 테스트
            </Button>
            {transport === "window" && (
              <Button
                variant="outline"
                disabled={!canSend}
                onClick={() => void run(request(false, true), false)}
              >
                입력만 하기
              </Button>
            )}
            <Button
              disabled={!canSend}
              onClick={() =>
                setReview({
                  request: request(false),
                  title: me ? "나와의 채팅" : room!.title,
                })
              }
            >
              <Send />
              전송 내용 확인
            </Button>
          </div>
          {review && (
            <div
              role="region"
              aria-label="실제 전송 확인"
              className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4"
            >
              <p className="text-sm font-semibold">{review.title}에 아래 내용을 한 번 전송합니다.</p>
              <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-sm">
                {review.request.text || "이미지 1장"}
              </p>
              {review.request.image ? (
                <p className="text-xs">이미지 1장 포함</p>
              ) : null}
              <div className="flex gap-2">
                <Button
                  disabled={busy}
                  onClick={() => void run(review.request, true)}
                >
                  {mentor ? "테스트 방에 전송" : "확인하고 실제 전송"}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setReview(null)}
                >
                  취소
                </Button>
              </div>
            </div>
          )}
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              {login.isPending && !mentor
                ? "Windows 로그인 창에서 계정 연결을 완료하세요."
                : "요청 결과를 확인하고 있습니다…"}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="whitespace-pre-wrap rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              {errorText(error)}
            </p>
          )}
          {receipt && (
            <div
              role="status"
              className="space-y-2 rounded-lg border bg-secondary p-4 text-sm"
            >
              <p>
                {receipt.status === "sent" && receipt.media
                  ? "서버에 저장된 이미지의 방 ID·발신자·파일 해시가 일치합니다."
                  : receiptLabels[receipt.status]}
              </p>
              {receipt.media && (
                <p className="text-xs">
                  이미지 {receipt.media.width} × {receipt.media.height} ·{" "}
                  {receipt.media.bytes.toLocaleString()}바이트
                </p>
              )}
              {receipt.replayed && (
                <p className="text-xs">
                  기존 요청의 저장된 결과입니다. 새로 전송하지 않았습니다.
                </p>
              )}
              {receipt.statusCode != null && receipt.statusCode !== 0 && (
                <p className="text-xs">서버 응답 코드: {receipt.statusCode}</p>
              )}
            </div>
          )}
          {command.isSuccess && !receipt && (
            <p role="status" className="rounded-lg bg-secondary p-4 text-sm">
              열린 채팅창 요청이 완료됐습니다. 아래 결과에서 입력·전송 상태를
              확인하세요.
            </p>
          )}
          {submitted && (
            <div className="space-y-2">
              {submitted.transport === "protocol" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => lookup.mutate()}
                  >
                    이 요청의 저장 결과 확인
                  </Button>
                  {command.isError && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void run(submitted, true)}
                    >
                      같은 요청 ID로 재연결
                    </Button>
                  )}
                </div>
              )}
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setText("");
                  setImage(undefined);
                  setSubmitted(null);
                  setReview(null);
                  setLookupResult(undefined);
                  command.reset();
                  lookup.reset();
                }}
              >
                새 메시지 작성
              </Button>
            </div>
          )}
          {currentResult !== undefined && (
            <details className="rounded-lg border bg-white p-3 text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                JSON 보기
              </summary>
              <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-all">
                {JSON.stringify(currentResult, null, 2)}
              </pre>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
